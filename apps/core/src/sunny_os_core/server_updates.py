"""What the server's update script did, read from the folder it writes (deploy/sunny_update.py).

The script runs on the NAS and restarts core, so core only reads: the last run, recent history,
and one notice per finished run. The folder is mounted read-only.
"""

from __future__ import annotations

import json
import logging
from datetime import datetime, timedelta
from pathlib import Path

from pydantic import ValidationError

from .clock import Clock
from .db import Database
from .notify.service import Notifier
from .schemas import ServerUpdateRun, ServerUpdates, Tier

log = logging.getLogger(__name__)

EVERY = timedelta(minutes=1)
#: "current" and "skipped" stay quiet.
ANNOUNCED = {"updated", "reverted", "revert_failed", "error"}
#: An older result is not announced, for example when core is set up again.
FRESH = timedelta(hours=2)
SHOWN = 10


def _version(side: object) -> str:
    if not isinstance(side, dict):
        return ""
    digest = str(side.get("digest") or "").removeprefix("sha256:")[:12]
    return str(side.get("version") or digest)[:40]


def _seconds(data: dict, key: str) -> float | None:
    value = data.get(key)
    return float(value) if isinstance(value, int | float) else None


def _run(data: object) -> ServerUpdateRun | None:
    if not isinstance(data, dict):
        return None
    try:
        return ServerUpdateRun(
            started_at=str(data["started_at"]),
            finished_at=data.get("finished_at"),
            status=data["status"],
            from_version=_version(data.get("from")),
            to_version=_version(data.get("to")),
            pull_s=_seconds(data, "pull_s"),
            restart_s=_seconds(data, "restart_s"),
            boot_s=_seconds(data, "boot_s"),
            revert_s=_seconds(data, "revert_s"),
            total_s=_seconds(data, "total_s"),
            error=str(data.get("error") or "")[:300],
        )
    except (KeyError, TypeError, ValidationError):
        return None


def _json(text: str) -> object:
    try:
        return json.loads(text)
    except ValueError:
        return None


def load(folder: Path | None) -> ServerUpdates:
    if folder is None:
        return ServerUpdates()
    try:
        last = _run(_json((folder / "last.json").read_text(encoding="utf-8")))
    except OSError:
        return ServerUpdates()
    try:
        lines = (folder / "history.jsonl").read_text(encoding="utf-8").splitlines()[-50:]
    except OSError:
        lines = []
    history = [run for run in (_run(_json(line)) for line in reversed(lines)) if run]
    return ServerUpdates(configured=True, last=last, history=history[:SHOWN])


def _took(seconds: float | None) -> str:
    if seconds is None:
        return ""
    return f" in {round(seconds)} s" if seconds < 120 else f" in {seconds / 60:.1f} min"


def notice(run: ServerUpdateRun) -> tuple[Tier, str]:
    new = run.to_version or "a new version"
    old = run.from_version or "the previous version"
    if run.status == "updated":
        return "info", f"Server updated to {new}{_took(run.total_s)}."
    if run.status == "reverted":
        return "important", f"Server update to {new} failed ({run.error}). Back on {old}."
    if run.status == "revert_failed":
        return "important", f"Server update to {new} failed, and going back to {old} failed too."
    return "important", f"Server update stopped: {run.error}."


class UpdateNotices:
    def __init__(self, folder: Path | None, db: Database, clock: Clock, notifier: Notifier) -> None:
        self.folder = folder
        self.db = db
        self.clock = clock
        self.notifier = notifier
        self._next: datetime | None = None

    async def check_due(self) -> None:
        now = self.clock.now()
        if self.folder is None or (self._next and now < self._next):
            return
        self._next = now + EVERY
        try:
            self.check(now)
        except Exception as error:  # a half-written or odd file must not stop the scheduler
            log.debug("update results not read: %s", type(error).__name__)

    def check(self, now: datetime) -> None:
        last = load(self.folder).last
        if not last or last.status not in ANNOUNCED or not last.finished_at:
            return
        if self.db.get("server_update_seen") == last.started_at:
            return
        self.db.put("server_update_seen", last.started_at)
        if now - datetime.fromisoformat(last.finished_at) > FRESH:
            return
        tier, text = notice(last)
        self.notifier.notify(tier, "Sunny OS", text, "system")
