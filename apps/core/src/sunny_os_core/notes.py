"""A copy of what Hermes runs on, in the vault, to read in Obsidian.

One way only: Hermes is read, never written. Files this copies are overwritten the next time, and
nothing outside the ``Hermes`` folder is touched.
"""

from __future__ import annotations

import asyncio
import logging
import re
from datetime import timedelta
from pathlib import Path

from .clock import Clock, iso, parse_iso
from .db import Database
from .hermes.base import HermesAdapter, HermesUnavailable
from .schemas import NotesStatus

log = logging.getLogger(__name__)

FOLDER = "Hermes"
STATE_KEY = "notes.state"
TRIED_KEY = "notes.tried"
EVERY = timedelta(hours=1)
ABOUT = "About this folder.md"
ABOUT_TEXT = """# Copied from Hermes

Sunny OS copies these notes from Hermes about once an hour: each profile's SOUL, memory, notes
about you and skills. Changes made here do not reach Hermes and are overwritten.
"""


def safe_name(name: str) -> str:
    """One file or folder name. The text comes from Hermes, so it cannot choose a path."""
    return re.sub(r"[^A-Za-z0-9 ._-]", "-", name).strip(" .")[:80] or "note"


class HermesNotes:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        hermes: HermesAdapter,
        vault: Path,
        secrets: list[str],
    ) -> None:
        self.db = db
        self.clock = clock
        self.hermes = hermes
        self.root = vault / FOLDER
        self.secrets = secrets
        self._lock = asyncio.Lock()

    def status(self) -> NotesStatus:
        state = self.db.get(STATE_KEY) or {}
        return NotesStatus(
            folder=str(self.root.resolve()),
            last_copied=state.get("last_copied"),
            files=len(state.get("files", [])),
            failed=state.get("failed", []),
            error=state.get("error"),
        )

    async def sync_if_due(self) -> bool:
        last = self.db.get(TRIED_KEY)
        if last and self.clock.now() - parse_iso(last) < EVERY:
            return False
        await self.sync()
        return True

    async def sync(self) -> NotesStatus:
        async with self._lock:
            # Marked first: a Hermes that is down is not asked again every minute.
            self.db.put(TRIED_KEY, iso(self.clock.now()))
            state = self.db.get(STATE_KEY) or {}
            try:
                read = await self.hermes.notes()
                files = await asyncio.to_thread(
                    self._write,
                    {
                        "/".join(safe_name(p) for p in (note.profile, *note.path)) + ".md": (
                            self._redact(note.text)
                        )
                        for note in read.notes
                    },
                    state.get("files", []),
                    complete=not read.failed,
                )
            except HermesUnavailable as error:
                self.db.put(STATE_KEY, state | {"error": str(error)})
            except OSError as error:
                log.warning("notes copy failed: %s", type(error).__name__)
                self.db.put(STATE_KEY, state | {"error": "the vault folder cannot be written"})
            else:
                self.db.put(
                    STATE_KEY,
                    {
                        "last_copied": iso(self.clock.now()),
                        "files": files,
                        "failed": sorted(read.failed)[:20],
                        "error": None,
                    },
                )
            return self.status()

    def _redact(self, text: str) -> str:
        for secret in self.secrets:
            text = text.replace(secret, "[redacted]")
        return text

    def _write(self, notes: dict[str, str], before: list[str], *, complete: bool) -> list[str]:
        """Returns the files now managed. Old ones are removed only after a complete read."""
        for name, text in {**notes, ABOUT: ABOUT_TEXT}.items():
            path = self.root / name
            body = text.encode("utf-8")
            # Left alone when unchanged, so Obsidian does not see every file move each hour.
            if path.is_file() and path.read_bytes() == body:
                continue
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
        if not complete:
            return sorted(set(before) | set(notes))
        root = self.root.resolve()
        for name in set(before) - set(notes):
            old = (self.root / name).resolve()
            if old.is_relative_to(root):
                old.unlink(missing_ok=True)
        return sorted(notes)
