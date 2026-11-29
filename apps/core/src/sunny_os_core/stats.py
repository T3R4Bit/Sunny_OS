"""The Deep Stats sections below the dashboard."""

from __future__ import annotations

from collections import defaultdict
from datetime import timedelta

from .activity import ActivityLog
from .clock import Clock, iso, parse_iso
from .db import Database
from .health.service import HealthService
from .hermes import HermesAdapter, HermesUnavailable
from .money.service import MoneyService
from .schemas import Point, Series, Stats, StatsSection


class StatsService:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        health: HealthService,
        money: MoneyService,
        hermes: HermesAdapter,
        activity: ActivityLog,
    ) -> None:
        self.db = db
        self.clock = clock
        self.health = health
        self.money = money
        self.hermes = hermes
        self.activity = activity

    def _sleep(self) -> StatsSection:
        days = self.health.days(30)
        if not days:
            return StatsSection(id="sleep", status="unconfigured")

        def series(key: str, label: str, unit: str, values: list) -> Series:
            return Series(
                id=key,
                label=label,
                unit=unit,
                points=[Point(day=d.day, value=v) for d, v in zip(days, values, strict=True)],
            )

        return StatsSection(
            id="sleep",
            series=[
                series(
                    "duration",
                    "Sleep duration",
                    "h",
                    [
                        None if d.sleep_minutes is None else round(d.sleep_minutes / 60, 2)
                        for d in days
                    ],
                ),
                series("quality", "Sleep quality", "", [d.sleep_quality for d in days]),
                series("readiness", "Readiness", "", [d.readiness for d in days]),
            ],
        )

    async def _agents(self) -> StatsSection:
        try:
            usage = await self.hermes.usage(30)
        except HermesUnavailable:
            return StatsSection(id="agents", status="error")
        calls: dict[str, int] = defaultdict(int)
        errors: dict[str, int] = defaultdict(int)
        for event in self.activity.since(30):
            day = event.ts[:10]
            if event.type == "tool_end":
                calls[day] += 1
            elif event.type == "error":
                errors[day] += 1

        def series(key: str, label: str, unit: str, pick) -> Series:
            return Series(
                id=key,
                label=label,
                unit=unit,
                points=[Point(day=d.day, value=pick(d)) for d in usage.days],
            )

        return StatsSection(
            id="agents",
            series=[
                series("runs", "Agent runs", "", lambda d: d.sessions),
                series("tokens", "Tokens", "", lambda d: d.tokens),
                series(
                    "success",
                    "Tool success rate",
                    "%",
                    lambda d: (
                        round(max(0.0, 1 - errors[d.day] / calls[d.day]) * 100, 1)
                        if calls[d.day]
                        else None
                    ),
                ),
                series("cost", "Cost", "$", lambda d: round(d.cost_usd, 2)),
            ],
        )

    async def _money(self) -> StatsSection:
        data = await self.money.overview()
        if data.status != "ok":
            return StatsSection(id="money", status=data.status)
        return StatsSection(id="money", bars=data.categories, bills=data.bills)

    def _projects(self) -> StatsSection:
        weekly = self.activity.weekly(6)
        today = self.clock.now().date()
        monday = today - timedelta(days=today.weekday())
        weeks = [monday - timedelta(weeks=n) for n in range(5, -1, -1)]
        out = []
        for project in sorted(weekly):
            for index, label in enumerate(("sessions", "commits")):
                out.append(
                    Series(
                        id=f"{project}:{label}",
                        label=project,
                        unit=label,
                        points=[
                            Point(day=w.isoformat(), value=weekly[project].get(w, (0, 0))[index])
                            for w in weeks
                        ],
                    )
                )
        return StatsSection(id="projects", series=out)

    def _infra(self) -> StatsSection:
        start = iso(self.clock.now() - timedelta(hours=48))
        rows = self.db.all("SELECT * FROM metrics WHERE ts >= ? ORDER BY ts", (start,))
        grouped: dict[str, dict[str, list[float]]] = defaultdict(lambda: defaultdict(list))
        for row in rows:
            hour = iso(parse_iso(row["ts"]).replace(minute=0, second=0))
            grouped[row["name"]][hour].append(row["value"])
        series = []
        for name in sorted(grouped):
            host, metric = name.rsplit(":", 1)
            series.append(
                Series(
                    id=name,
                    label=f"{host} {metric.upper().replace('_', ' ')}",
                    unit="%",
                    points=[
                        Point(day=hour, value=round(sum(v) / len(v), 1))
                        for hour, v in sorted(grouped[name].items())
                    ],
                )
            )
        return StatsSection(id="infra", series=series)

    async def build(self, scopes: frozenset[str]) -> Stats:
        sections = [self._sleep(), await self._agents()]
        if "finance:read" in scopes:
            sections.append(await self._money())
        sections += [self._projects(), self._infra()]
        return Stats(sections=sections)
