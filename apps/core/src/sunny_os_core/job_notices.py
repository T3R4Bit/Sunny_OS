"""Tells the owner when one of Hermes's scheduled jobs has run.

Hermes has no Home Assistant channel of its own, so core watches the job list and sends the notice
through ``Notifier``. Only the job's name and outcome go out, never its report or error text.
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta

from .clock import Clock
from .db import Database
from .hermes.base import HermesAdapter
from .notify.service import Notifier
from .schemas import Tier

log = logging.getLogger(__name__)

EVERY = timedelta(minutes=5)


class JobNotices:
    def __init__(
        self, db: Database, clock: Clock, hermes: HermesAdapter, notifier: Notifier
    ) -> None:
        self.db = db
        self.clock = clock
        self.hermes = hermes
        self.notifier = notifier
        self._next: datetime | None = None

    async def check_due(self) -> None:
        now = self.clock.now()
        if self._next and now < self._next:
            return
        self._next = now + EVERY
        try:
            await self.check()
        except Exception as error:  # Hermes may be down or not set up
            log.debug("job list not read: %s", type(error).__name__)

    async def check(self) -> None:
        """A job seen for the first time is only recorded, so old runs are not announced."""
        jobs = await self.hermes.scheduled()
        seen: dict[str, str] = self.db.get("job_runs", {})
        for job in jobs:
            ran = job.last_run_at or ""
            if job.id in seen and ran and seen[job.id] != ran:
                name = " ".join(job.name.split())[:100]
                tier: Tier = "important" if job.last_failed else "info"
                outcome = "failed" if job.last_failed else "finished"
                self.notifier.notify(tier, "Sunny OS", f"{name}: {outcome}.", "agent")
            seen[job.id] = ran
        self.db.put("job_runs", seen)
