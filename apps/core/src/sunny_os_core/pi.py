"""Updates for the Pi screen.

Core never reaches into the Pi and never sends it a command. It only holds a wish, "check" or
"install", which the updater on the Pi reads and answers. What each word does is fixed on the Pi.
"""

from __future__ import annotations

import secrets
from datetime import timedelta

from .clock import Clock, iso, parse_iso
from .db import Database
from .schemas import PiAction, PiReport, PiUpdate

KEY = "pi.update"
#: A wish older than this may be replaced: the Pi was off, or its updater stopped.
STALE = timedelta(minutes=30)
#: How long after its last visit the updater still counts as there.
SEEN = timedelta(minutes=5)


class Busy(Exception):
    pass


class PiUpdates:
    def __init__(self, db: Database, clock: Clock) -> None:
        self.db = db
        self.clock = clock

    def state(self) -> PiUpdate:
        state = PiUpdate(**self.db.get(KEY, {}))
        if state.seen_at:
            state.online = self.clock.now() - parse_iso(state.seen_at) < SEEN
        return state

    def _save(self, state: PiUpdate) -> PiUpdate:
        self.db.put(KEY, state.model_dump(exclude={"online"}))
        return self.state()

    def ask(self, action: PiAction) -> PiUpdate:
        state = self.state()
        asked = state.requested_at
        if state.pending and asked and self.clock.now() - parse_iso(asked) < STALE:
            raise Busy(f"the Pi has not finished the last {state.pending} yet")
        state.pending = action
        state.request_id = secrets.token_hex(8)
        state.requested_at = iso(self.clock.now())
        return self._save(state)

    def visit(self) -> PiUpdate:
        """The updater asking what is wanted."""
        state = self.state()
        state.seen_at = iso(self.clock.now())
        return self._save(state)

    def report(self, report: PiReport) -> PiUpdate:
        state = self.state()
        now = iso(self.clock.now())
        state.seen_at = now
        if report.request_id != state.request_id or not state.pending:
            return self._save(state)
        state.last_action = state.pending
        state.pending = None
        state.ok = report.ok
        state.message = report.message
        state.finished_at = now
        if report.ok:
            state.waiting = report.waiting
            state.packages = report.packages
        return self._save(state)
