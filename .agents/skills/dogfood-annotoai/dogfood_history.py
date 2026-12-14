"""Match delivery identities and keep a durable report queue for one target."""

from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import json
import os
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from uuid import uuid4


def _identity(value):
    if not isinstance(value, dict) or not re.fullmatch(
        r"(?:[0-9a-f]{40}|[0-9a-f]{64})", str(value.get("commit", ""))
    ):
        raise ValueError("identity requires a full Git commit ID")
    if any(
        not isinstance(key, str) or not isinstance(field, str) or not field.strip()
        for key, field in value.items()
    ):
        raise ValueError("identity fields require nonempty strings")
    return dict(value)


def matches_identity(selected, active):
    """Require each selected field to match independent active-target evidence."""
    selected = _identity(selected)
    return active is not None and all(
        active.get(field) == expected for field, expected in selected.items()
    )


@contextmanager
def open_history(path, repository, target):
    """Hold the target lock from inspection through report confirmation."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.with_name(path.name + ".lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        scope = {"version": 1, "repository": repository, "target": target}
        try:
            with path.open(encoding="utf-8") as stream:
                state = json.load(stream)
        except FileNotFoundError:
            state = {**scope, "baseline": None, "pending": []}
        if any(state.get(key) != value for key, value in scope.items()):
            raise ValueError(f"history schema or target mismatch: {path}")
        yield History(path, state)


class History:
    def __init__(self, path, state):
        self._path = path
        self._state = state

    @property
    def baseline(self):
        return self._state["baseline"]

    @property
    def previous(self):
        return self._state.get("previous")

    @property
    def pending(self):
        return tuple(self._state["pending"])

    def remember_initial_target(self, trusted_before):
        """Save the comparison origin before the first target change."""
        if self.baseline is not None or self._state.get("initial_target") is not None:
            return
        identity = _identity(trusted_before) if trusted_before is not None else None
        self._save(initial_target={"identity": identity})

    def comparison_base(self, trusted_before=None):
        """Return the comparison identity and its basis."""
        if self.baseline is not None:
            return self.baseline["identity"], "last-verified"
        initial_target = self._state.get("initial_target")
        if initial_target is not None:
            trusted_before = initial_target["identity"]
        if trusted_before is None:
            return None, "unknown"
        return _identity(trusted_before), "pre-run"

    def record_verified(
        self, selected, active, smoke_passed, *, source_ref, trusted_before=None,
        comparison=None,
    ):
        """Save the baseline and any new receipt together. Return the new receipt."""
        selected = _identity(selected)
        if smoke_passed is not True or not matches_identity(selected, active):
            raise ValueError("active identity and smoke test must both pass")
        starting_identity, basis = self.comparison_base(trusted_before)
        baseline = {
            "identity": selected,
            "source_ref": source_ref,
            "verified_at": datetime.now(timezone.utc).isoformat(),
        }
        receipt = None
        if not matches_identity(selected, starting_identity):
            receipt = {
                "id": uuid4().hex,
                "from": starting_identity,
                "to": baseline,
                "basis": basis,
                "comparison": comparison,
            }
        pending = [*self.pending, receipt] if receipt else list(self.pending)
        previous = self.baseline if receipt and self.baseline else self.previous
        self._save(baseline=baseline, previous=previous, pending=pending, initial_target=None)
        return receipt

    def confirm_report(self, receipt_id):
        """Remove a receipt after its report destination confirms success."""
        pending = [item for item in self.pending if item["id"] != receipt_id]
        if len(pending) != len(self.pending):
            self._save(pending=pending)

    def _save(self, **updates):
        state = {**self._state, **updates}
        with NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=self._path.parent,
            prefix=self._path.name + ".", delete=False,
        ) as stream:
            temp = Path(stream.name)
            try:
                json.dump(state, stream, ensure_ascii=False, allow_nan=False)
                stream.write("\n")
                stream.flush()
                os.fsync(stream.fileno())
                os.replace(temp, self._path)
                directory = os.open(self._path.parent, os.O_RDONLY)
                try:
                    os.fsync(directory)
                finally:
                    os.close(directory)
            finally:
                temp.unlink(missing_ok=True)
        self._state = state
