"""The one path to a model (through Hermes), queued, with day and night spend budgets.

``llm.oneshot`` returns no usage figures, so spend is estimated from text length.
"""

from __future__ import annotations

import asyncio

from .clock import Clock, logging_day
from .compute import ComputeQueue, Priority, WorkTimer
from .db import Database
from .hermes import HermesAdapter

CHARS_PER_TOKEN = 4
#: The compute queue's lane for model calls.
MODEL_LANE = "model"


class BudgetExceeded(Exception):
    pass


class Llm:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        hermes: HermesAdapter,
        budgets: dict[str, float],
        usd_per_mtoken: float,
        queue: ComputeQueue,
    ) -> None:
        self.db = db
        self.clock = clock
        self.hermes = hermes
        self.budgets = budgets
        self.rate = usd_per_mtoken
        self.queue = queue
        #: What running calls may still cost, by bucket.
        self._held: dict[str, float] = {}

    def estimate(self, *texts: str, output_tokens: int = 0) -> float:
        tokens = sum(len(t) for t in texts) / CHARS_PER_TOKEN + output_tokens
        return tokens * self.rate / 1_000_000

    def spent(self, bucket: str) -> float:
        row = self.db.one(
            "SELECT usd FROM spend WHERE day = ? AND bucket = ?",
            (logging_day(self.clock.now()).isoformat(), bucket),
        )
        return row["usd"] if row else 0.0

    def _charge(self, bucket: str, usd: float) -> None:
        self.db.run(
            "INSERT INTO spend (day, bucket, usd) VALUES (?,?,?) "
            "ON CONFLICT(day, bucket) DO UPDATE SET usd = usd + excluded.usd",
            (logging_day(self.clock.now()).isoformat(), bucket, usd),
        )

    async def ask(
        self,
        instructions: str,
        text: str,
        *,
        priority: Priority,
        kind: str,
        bucket: str = "day",
        max_tokens: int = 800,
        limit_usd: float | None = None,
        timer: WorkTimer | None = None,
    ) -> str:
        """Waits its turn in the compute queue.

        ``kind`` is a fixed label the queue shows, never anything from the call's text.
        ``limit_usd`` is the calling job's own budget, inside the bucket's. ``timer`` stands
        still while the call waits.
        """
        ceiling = self.estimate(instructions, text, output_tokens=max_tokens)

        async def call() -> str:
            # Checked as the call starts, counting what other running calls may still cost.
            held = self._held.get(bucket, 0.0)
            if self.spent(bucket) + held + ceiling > self.budgets[bucket]:
                raise BudgetExceeded(f"{bucket} spend budget reached")
            if limit_usd is not None and ceiling > limit_usd:
                raise BudgetExceeded("job spend budget reached")
            self._held[bucket] = held + ceiling
            try:
                reply = await self.hermes.oneshot(instructions, text, max_tokens)
            except asyncio.CancelledError:
                # Given up part way: the input was sent, so it is counted.
                self._charge(bucket, self.estimate(instructions, text))
                raise
            finally:
                self._held[bucket] -= ceiling
            self._charge(bucket, self.estimate(instructions, text, reply))
            return reply

        return await self.queue.run(MODEL_LANE, priority, kind, call, timer)
