"""Publish and resolve local AnnoToAI builds without contacting Ego."""

import argparse
import json
from pathlib import Path
import re
import shutil
import sys
from tempfile import TemporaryDirectory

from target import COMMIT, REPOSITORY, STATE, TARGET, build_identity, read_json

ROOT = Path.home() / ".local/share/annotoai"


def release(commit):
    if not re.fullmatch(COMMIT, commit):
        raise ValueError("expected a full commit SHA")
    directory = ROOT / "releases" / commit
    dist = directory / "dist"
    identity = read_json(directory / "identity.json")
    if directory.is_symlink() or identity.get("commit") != commit or build_identity(dist) != identity:
        raise ValueError(f"published identity mismatch for {commit}")
    return dict(identity, version=read_json(dist / "manifest.json")["version"], path=str(dist),
                source=read_json(directory / "source.json"))


def publish(candidate, ref, commit, digest):
    identity = {"commit": commit, "artifact_sha256": digest}
    if not re.fullmatch(COMMIT, commit) or build_identity(candidate) != identity:
        raise ValueError("candidate differs from verified build")
    directory = ROOT / "releases" / commit
    directory.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=ROOT) as tmp:
        stage = Path(tmp) / "release"
        if not directory.exists():
            shutil.copytree(candidate, stage / "dist", symlinks=True)
            if build_identity(stage / "dist") != identity:
                raise ValueError("staged bytes changed")
            (stage / "identity.json").write_text(json.dumps(identity))
            (stage / "source.json").write_text(json.dumps(ref))
            stage.rename(directory)
        result = release(commit)
        if result["artifact_sha256"] != digest:
            raise ValueError("different bytes already published for this commit")
        if ref == "refs/heads/main":
            pointer = Path(tmp) / "main.json"
            pointer.write_text(json.dumps(identity))
            pointer.replace(ROOT / "main.json")
        return dict(result, published_from=ref, result="PUBLISHED")


def resolve(selection):
    if selection == "previous":
        history = read_json(STATE / "history.json")
        if (history["version"], history["repository"], history["target"]) != (1, REPOSITORY, TARGET):
            raise ValueError("history target mismatch")
        previous = history.get("previous")
        if not previous:
            raise ValueError("no previous verified build")
        identity, ref = previous["identity"], previous["source_ref"]
    elif selection == "main":
        identity, ref = read_json(ROOT / "main.json"), "refs/heads/main"
    else:
        return release(selection)
    result = release(identity["commit"])
    if result["artifact_sha256"] != identity["artifact_sha256"]:
        raise ValueError("saved digest differs from release")
    return dict(result, source=ref)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("list")
    commands.add_parser("resolve").add_argument("selection", nargs="?", default="main")
    build = commands.add_parser("publish")
    build.add_argument("candidate", type=Path)
    for name in ("ref", "commit", "digest"):
        build.add_argument(name)
    args = parser.parse_args()
    try:
        if args.command == "publish":
            result = publish(args.candidate, args.ref, args.commit, args.digest)
        elif args.command == "list":
            result = [release(path.name) for path in sorted((ROOT / "releases").glob("*"))]
        else:
            result = resolve(args.selection)
    except (OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(json.dumps(dict(result="BLOCKED", reason=str(error))))
        return 1
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    sys.exit(main())
