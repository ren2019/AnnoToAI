import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import releases
import target


class Releases(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name)
        for module, key in ((releases, "ROOT"), (releases, "STATE"), (target, "STATE")):
            change = patch.object(module, key, base / key)
            change.start()
            self.addCleanup(change.stop)
        self.dist = base / "dist"
        self.dist.mkdir()

    def build(self, letter, ref="refs/heads/main"):
        commit = letter * 40
        (self.dist / "manifest.json").write_text(json.dumps({
            "version": "1.0.0", "version_name": f"1.0.0 (git {commit})"
        }))
        identity = target.build_identity(self.dist)
        releases.publish(self.dist, ref, commit, identity["artifact_sha256"])
        return identity

    def test_short_label_keeps_full_identity(self):
        source = self.dist.parent
        for name in ("manifest.json", "package.json"):
            (source / name).write_text('{"version":"1.0.0"}')
        (self.dist / "about.html").touch()
        commit = "1234567" + "a" * 33
        with patch.object(target, "git", side_effect=[commit, ""]):
            prepared = target.prepare(source, "refs/heads/main", commit)
        manifest = target.read_json(self.dist / "manifest.json")
        self.assertEqual(manifest["version_name"], "1.0.0 (git 1234567)")
        self.assertEqual(prepared["commit"], commit)
        payload = target.fingerprint(self.dist, ignore_build_label=True)
        metadata = self.dist / "build.json"
        metadata.write_text(json.dumps({"commit": "1234567" + "b" * 33}))
        self.assertNotEqual(target.build_identity(self.dist)["artifact_sha256"], prepared["artifact_sha256"])
        self.assertEqual(target.fingerprint(self.dist, ignore_build_label=True), payload)
        metadata.write_text(json.dumps({"commit": "f" * 40}))
        with self.assertRaises(ValueError):
            target.build_identity(self.dist)
        metadata.unlink()
        with self.assertRaises(FileNotFoundError):
            target.build_identity(self.dist)

    def test_publication(self):
        first = self.build("a")
        self.build("a")
        self.build("b", "refs/heads/topic")
        self.assertEqual(releases.resolve("main")["commit"], first["commit"])
        self.assertFalse(target.STATE.exists())
        (self.dist / "extra").write_text("changed")
        with self.assertRaises(ValueError):
            self.build("a")
        path = Path(releases.resolve(first["commit"])["path"])
        (path / "extra").write_text("changed")
        with self.assertRaises(ValueError):
            releases.resolve("main")
        with self.assertRaises(ValueError):
            releases.resolve("../")

    def test_previous_distinct_verified_release(self):
        a, b = self.build("a"), self.build("b")
        ref = "refs/heads/main"
        path = target.STATE / "history.json"
        with target.open_history(path, target.REPOSITORY, target.TARGET) as history:
            history.record_verified(a, a, True, source_ref=ref)
        legacy = target.read_json(path)
        legacy.pop("previous")
        path.write_text(json.dumps(legacy))
        with self.assertRaises(ValueError):
            releases.resolve("previous")
        with target.open_history(path, target.REPOSITORY, target.TARGET) as history:
            for identity in (b, b):
                history.record_verified(identity, identity, True, source_ref=ref)
        self.assertEqual(releases.resolve("previous")["commit"], a["commit"])
        with patch.object(target, "observe", side_effect=AssertionError):
            with self.assertRaisesRegex(ValueError, "previous verified"):
                target.deploy(self.dist, ref, b, False, rollback=True)

        def observe(**kwargs):
            identity = target.build_identity(self.dist)
            return dict(identity=identity, runtime={"version": "1.0.0"}, smoke=True,
                        disk_sha256=identity["artifact_sha256"], files_match_runtime=True)

        def exchange(live, replacement):
            temp = live.with_name("temp")
            live.rename(temp)
            replacement.rename(live)
            temp.rename(replacement)

        candidate = Path(releases.resolve("previous")["path"])
        with patch.object(target, "LIVE", self.dist), patch.object(target, "observe", observe), \
                patch.object(target, "exchange", exchange), patch.object(target, "change_evidence", return_value={}):
            self.assertEqual(target.deploy(candidate, ref, a, False, rollback=True)["result"], "VERIFIED")
        self.assertEqual(target.build_identity(self.dist), a)
        self.assertEqual(releases.resolve("previous")["commit"], b["commit"])
