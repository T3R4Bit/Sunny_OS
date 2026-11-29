from __future__ import annotations

from datetime import timedelta

from ..adapters import SourceError, Unconfigured
from ..clock import Clock
from ..schemas import Money, MoneySnapshot
from . import analysis
from .adapter import MoneyAdapter
from .warren import WarrenAdapter


class MoneyService:
    def __init__(self, adapter: MoneyAdapter, warren: WarrenAdapter, clock: Clock) -> None:
        self.adapter = adapter
        self.warren = warren
        self.clock = clock

    async def overview(self) -> Money:
        today = self.clock.now().date()
        try:
            warren = await self.warren.snapshot()
        except (Unconfigured, SourceError):
            warren = None
        try:
            accounts = await self.adapter.accounts()
            rows = await self.adapter.transactions(today - timedelta(days=150))
            holdings = await self.adapter.holdings()
        except Unconfigured as error:
            return Money(
                status="unconfigured", source=self.adapter.source, error=str(error), warren=warren
            )
        except SourceError as error:
            return Money(
                status="error", source=self.adapter.source, error=str(error), warren=warren
            )
        repeated = analysis.recurring(rows, today)
        return Money(
            status="ok",
            source=self.adapter.source,
            accounts=accounts,
            categories=analysis.categories(rows, today),
            recurring=repeated,
            bills=analysis.upcoming(repeated, today),
            flags=analysis.flags(rows, today),
            holdings=holdings,
            warren=warren,
        )

    async def snapshot(self) -> MoneySnapshot:
        data = await self.overview()
        if data.status == "unconfigured":
            raise Unconfigured(data.error or "")
        if data.status == "error":
            raise SourceError(data.error or "money source failed")
        return MoneySnapshot(
            net_worth=round(sum(a.balance for a in data.accounts), 2),
            cash=round(
                sum(a.balance for a in data.accounts if a.kind in ("checking", "savings")), 2
            ),
            spend_month=round(sum(c.value for c in data.categories), 2),
            spend_prev_month=round(sum(c.previous or 0 for c in data.categories), 2),
            bills_due=len(data.bills),
            flags=len(data.flags),
        )
