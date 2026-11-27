"""The one path to a model (through Hermes), with day and night spend budgets.

``llm.oneshot`` returns no usage figures, so spend is estimated from text length.
"""

from __future__ import annotations

from .clock import Clock, logging_day
from .db import Database
from .hermes import HermesAdapter

CHARS_PER_TOKEN = 4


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
    ) -> None:
        self.db = db
        self.clock = clock
        self.hermes = hermes
        self.budgets = budgets
        self.rate = usd_per_mtoken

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
        bucket: str = "day",
        max_tokens: int = 800,
        limit_usd: float | None = None,
    ) -> str:
        """``limit_usd`` is the calling job's own budget, inside the bucket's."""
        ceiling = self.estimate(instructions, text, output_tokens=max_tokens)
        if self.spent(bucket) + ceiling > self.budgets[bucket]:
            raise BudgetExceeded(f"{bucket} spend budget reached")
        if limit_usd is not None and ceiling > limit_usd:
            raise BudgetExceeded("job spend budget reached")
        reply = await self.hermes.oneshot(instructions, text, max_tokens)
        self._charge(bucket, self.estimate(instructions, text, reply))
        return reply
