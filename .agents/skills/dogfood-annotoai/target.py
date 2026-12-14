"""Prepare one Ego build and update the existing daily unpacked installation."""

import argparse
from contextlib import contextmanager
import ctypes
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
from tempfile import mkdtemp
from threading import Thread
from uuid import uuid4

from dogfood_history import matches_identity, open_history

REPOSITORY = "ren2019/AnnoToAI"
PROFILE_ID = "Profile 1"
PROFILE_NAME = "默认主登录态日常账号"
EXTENSION_ID = "nkeiifghepclhichaaehhgdombmfnnpd"
LIVE = Path.home() / "projects/experiment/AnnoToAI/dist"
STATE = Path.home() / ".local/state/annotoai/ego-profile-1"
TARGET = f"Ego Lite/{PROFILE_ID}/{EXTENSION_ID}"
VERSION = r"(?:0|[1-9][0-9]*)"
COMMIT = r"[0-9a-f]{40}"


class MissingEvidence(ValueError):
    """The browser did not return usable runtime evidence."""


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def fingerprint(path, *, ignore_build_label=False):
    if path.is_symlink() or not path.is_dir():
        raise ValueError(f"expected a real extension directory: {path}")
    digest = hashlib.sha256()
    for entry in sorted(path.rglob("*")):
        if entry.is_symlink() or not (entry.is_dir() or entry.is_file()):
            raise ValueError(f"unsupported extension entry: {entry}")
        if entry.is_file():
            if ignore_build_label and entry == path / "build.json":
                continue
            digest.update(os.fsencode(entry.relative_to(path)) + b"\0")
            if ignore_build_label and entry == path / "manifest.json":
                manifest = read_json(entry)
                manifest.pop("version_name", None)
                digest.update(hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).digest())
            else:
                digest.update(bytes.fromhex(sha256(entry)))
    return digest.hexdigest()


def git(*args, cwd=LIVE.parent):
    return subprocess.check_output(["git", *args], cwd=cwd, text=True).strip()


def build_identity(path):
    manifest = read_json(path / "manifest.json")
    version, label = manifest["version"], manifest.get("version_name", "")
    match = re.fullmatch(re.escape(version) + rf" \(git ({COMMIT})\)", label)
    if match:
        commit = match[1]
    elif re.fullmatch(re.escape(version) + r" \(git [0-9a-f]{7}\)", label):
        build = read_json(path / "build.json")
        if not isinstance(build, dict) or set(build) != {"commit"} or not isinstance(build["commit"], str):
            raise ValueError("invalid build metadata")
        commit = build["commit"]
        if not re.fullmatch(COMMIT, commit) or label != f"{version} (git {commit[:7]})":
            raise ValueError("build commit differs from version label")
    else:
        return None
    return {"commit": commit, "artifact_sha256": fingerprint(path)}


def prepare(source, ref, commit):
    if source == LIVE.parent.resolve() or (source / "dist").resolve() == LIVE.resolve():
        raise ValueError("build must use an isolated checkout")
    if not re.fullmatch(COMMIT, commit) or git("rev-parse", "HEAD", cwd=source) != commit:
        raise ValueError("checkout does not match the locked commit")
    if git("--no-optional-locks", "status", "--porcelain", "--untracked-files=all", cwd=source):
        raise ValueError("build checkout is dirty")
    dist = source / "dist"
    fingerprint(dist)
    if not (dist / "about.html").is_file():
        raise ValueError("this revision predates the extension About page required for runtime proof")
    manifest = read_json(source / "manifest.json")
    version = manifest["version"]
    if version != read_json(source / "package.json")["version"]:
        raise ValueError("package.json and manifest.json versions differ")
    if not re.fullmatch(rf"{VERSION}\.{VERSION}\.{VERSION}", version) or any(
        int(part) > 65535 for part in version.split(".")
    ) or version == "0.0.0":
        raise ValueError("expected a Chromium-compatible three-part version")
    if ref.startswith("refs/tags/") and ref != f"refs/tags/v{version}":
        raise ValueError("tag must be v followed by the source version")
    manifest["version_name"] = f"{version} (git {commit[:7]})"
    (dist / "build.json").write_text(json.dumps({"commit": commit}) + "\n")
    (dist / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False) + "\n")
    return {"source": ref, "version": version, **build_identity(dist)}


def observe(*, fixture=None, label=None):
    config = dict(profileId=PROFILE_ID, profileName=PROFILE_NAME, extensionId=EXTENSION_ID,
                  path=str(LIVE), runId=uuid4().hex[:8], fixture=fixture,
                  reload=label is not None, expectedLabel=label)
    script = Path(__file__).with_name("ego.mjs").read_text(encoding="utf-8")
    result = subprocess.run(
        ["ego-browser", "nodejs"], input=f"const config = {json.dumps(config)};\n{script}",
        check=True, text=True, capture_output=True, timeout=90,
    )
    output = result.stdout + "\n" + result.stderr
    line = next((line for line in output.splitlines() if line.startswith("ANNOTOAI_RESULT ")), None)
    if line is None:
        raise MissingEvidence(f"Ego inspection returned no evidence: {output.strip()}")
    observation = json.loads(line.removeprefix("ANNOTOAI_RESULT "))
    disk = read_json(LIVE / "manifest.json")
    runtime = observation["runtime"]
    consistent = (
        disk["version"] == runtime["version"] and disk.get("version_name", "") == runtime["label"]
        and all(sha256(LIVE / name) == digest for name, digest in runtime["hashes"].items())
    )
    observation["files_match_runtime"] = consistent
    observation["disk_sha256"] = fingerprint(LIVE)
    observation["identity"] = build_identity(LIVE) if consistent else None
    return observation


class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(b'<!doctype html><title>AnnoToAI smoke test</title><h1 id="fixture">Annotation fixture</h1>')

    def log_message(self, *_args):
        pass


@contextmanager
def loopback():
    with ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        worker = Thread(target=server.serve_forever)
        worker.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/{uuid4().hex}"
        finally:
            server.shutdown()
            worker.join()


def exchange(first, second):
    # macOS renamex_np with RENAME_SWAP atomically exchanges directories on one volume.
    swap = ctypes.CDLL(None, use_errno=True).renamex_np
    swap.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
    if swap(os.fsencode(first), os.fsencode(second), 2) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error))


def change_evidence(before, selected):
    if before is None:
        return {"history": "unknown"}
    old, new = before["commit"], selected["commit"]
    try:
        common = git("merge-base", old, new)
        return {
            "history": "same" if old == new else "forward" if common == old
            else "downgrade" if common == new else "divergent",
            "added": git("log", "--format=%H %s", f"{old}..{new}").splitlines(),
            "removed": git("log", "--format=%H %s", f"{new}..{old}").splitlines(),
        }
    except subprocess.CalledProcessError:
        return {"history": "Git comparison unavailable", "from": old, "to": new}


def cleanup(keep):
    # Only backups with a success marker written after verified installation are eligible.
    outcome = {"retained": str(keep), "removed": [], "skipped": [], "errors": []}
    for run in sorted(keep.parent.iterdir()):
        if run == keep or run.is_symlink() or not run.is_dir() or not run.name.startswith("swap-"):
            continue
        receipt = run / "rollback.json"
        try:
            if receipt.is_symlink() or not receipt.is_file():
                outcome["skipped"].append(str(run))
                continue
            expected = read_json(receipt)["verified_rollback_sha256"]
            if set(p.name for p in run.iterdir()) != {"dist", "rollback.json"} or (
                fingerprint(run / "dist") != expected
            ):
                raise ValueError("backup contents differ from receipt")
            shutil.rmtree(run)
            outcome["removed"].append(str(run))
        except (OSError, ValueError, KeyError, TypeError) as error:
            outcome["errors"].append(f"{run}: {error}")
    return outcome


def deploy(candidate, ref, expected, reinstall, rollback=False):
    selected = build_identity(candidate)
    if selected != expected:
        raise ValueError("candidate bytes do not match locked identity")
    with open_history(STATE / "history.json", REPOSITORY, TARGET) as history, loopback() as fixture:
        prior, pending = history.baseline, history.pending
        if rollback and (not history.previous or history.previous["identity"] != expected
                         or history.previous["source_ref"] != ref):
            raise ValueError("previous verified build changed")
        before = observe()
        observed = before["identity"]
        report = dict(target=TARGET, source=ref, selected=selected, baseline=prior,
                      before=before, replay=pending)
        if ref == "refs/heads/main" and not rollback:
            running = tuple(map(int, before["runtime"]["version"].split(".")))
            incoming = tuple(map(int, read_json(candidate / "manifest.json")["version"].split(".")))
            if incoming < running:
                return dict(report, result="BLOCKED", reason="main would lower the installed numeric version")
            if (
                incoming == running
                and fingerprint(candidate, ignore_build_label=True) != fingerprint(LIVE, ignore_build_label=True)
            ):
                return dict(report, result="BLOCKED", reason="main changes the extension payload without a version bump")
        swap_dir = None
        swapped = False
        verified_rollback = False
        try:
            if before["files_match_runtime"]:
                try:
                    repeat = observe(fixture=fixture)
                    verified_rollback = repeat["smoke"] and repeat["runtime"] == before["runtime"] and (
                        repeat["disk_sha256"] == before["disk_sha256"] and repeat["files_match_runtime"]
                    )
                except (subprocess.SubprocessError, ValueError):
                    pass
            if matches_identity(selected, observed) and verified_rollback and not reinstall:
                after = repeat
            else:
                history.remember_initial_target(observed)
                backup_root = STATE / "backups"
                backup_root.mkdir(parents=True, exist_ok=True)
                swap_dir = Path(mkdtemp(prefix="swap-", dir=backup_root))
                replacement = swap_dir / "dist"
                shutil.copytree(candidate, replacement)
                if fingerprint(replacement) != selected["artifact_sha256"]:
                    raise ValueError("staged bytes differ from selected artifact")
                if fingerprint(LIVE) != before["disk_sha256"]:
                    raise ValueError("live files changed after inspection")
                exchange(LIVE, replacement)
                swapped = True
                report["recovery_dir"] = str(swap_dir)
                label = read_json(LIVE / "manifest.json")["version_name"]
                after = observe(fixture=fixture, label=label)
                if not after["smoke"] or not matches_identity(selected, after["identity"]):
                    raise ValueError("active build or smoke result differs from selection")
        except (OSError, ValueError, subprocess.SubprocessError) as error:
            missing_proof = isinstance(error, (MissingEvidence, subprocess.TimeoutExpired))
            status = "UNVERIFIED" if swapped and missing_proof else "FAILED"
            report.update(result=status, reason=describe(error), action="attempted update" if swapped else "unchanged")
            if swapped and before["files_match_runtime"]:
                try:
                    if fingerprint(replacement) != before["disk_sha256"] or fingerprint(LIVE) != selected["artifact_sha256"]:
                        raise ValueError("backup or candidate changed during install")
                    exchange(LIVE, replacement)
                    final = observe(fixture=fixture, label=before["runtime"]["label"])
                    report["final"] = final
                    report["rollback_verified"] = final["smoke"] and final["files_match_runtime"] and (
                        final["disk_sha256"] == before["disk_sha256"]
                    )
                except (OSError, ValueError, subprocess.SubprocessError) as failure:
                    report["rollback_error"] = describe(failure)
            if swapped and "final" not in report:
                try:
                    report["final"] = observe()
                except (OSError, ValueError, subprocess.SubprocessError) as failure:
                    report["final_unknown"] = describe(failure)
            return report

        start, _ = history.comparison_base(observed)
        report.update(action="reinstalled" if swapped and matches_identity(selected, observed) else
                      "updated" if swapped else "skipped", final=after)
        try:
            receipt = history.record_verified(selected, after["identity"], after["smoke"], source_ref=ref,
                                              trusted_before=observed, comparison=change_evidence(start, selected))
        except (OSError, ValueError) as error:
            return dict(report, result="UNVERIFIED", reason=f"history write failed: {error}")
        report.update(result="NO CHANGE" if prior and not swapped and not pending and not receipt
                      else "VERIFIED", receipt=receipt, cleanup="skipped")
        if swapped and verified_rollback:
            try:
                (swap_dir / "rollback.json").write_text(json.dumps(
                    {"verified_rollback_sha256": before["disk_sha256"]}) + "\n")
                report["cleanup"] = cleanup(swap_dir)
            except (OSError, ValueError) as error:
                report["cleanup"] = {"retained": str(swap_dir), "error": str(error)}
        return report


def describe(error):
    return str(getattr(error, "stderr", "") or error).strip()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    subs = parser.add_subparsers(dest="command", required=True)
    subs.add_parser("inspect")
    build = subs.add_parser("prepare")
    build.add_argument("source", type=Path)
    build.add_argument("ref")
    build.add_argument("commit")
    install = subs.add_parser("deploy")
    install.add_argument("candidate", type=Path)
    install.add_argument("ref")
    install.add_argument("commit")
    install.add_argument("sha256")
    install.add_argument("--reinstall", action="store_true")
    install.add_argument("--rollback", action="store_true")
    args = parser.parse_args()
    try:
        if args.command == "inspect":
            result = observe()
        elif args.command == "prepare":
            result = prepare(args.source.resolve(), args.ref, args.commit)
        else:
            result = deploy(args.candidate, args.ref,
                            {"commit": args.commit, "artifact_sha256": args.sha256}, args.reinstall, args.rollback)
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        result = {"result": "BLOCKED", "reason": describe(error)}
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result.get("result") in (None, "VERIFIED", "NO CHANGE") else 1


if __name__ == "__main__":
    sys.exit(main())
