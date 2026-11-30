from __future__ import annotations

import json
import logging
from datetime import date, datetime, time, timedelta
from statistics import mean

from ..adapters import SourceError, Unconfigured
from ..adapters.weather import WeatherAdapter
from ..clock import Clock, iso, logging_day, parse_iso
from ..db import Database
from ..schemas import (
    Bar,
    Correlation,
    Health,
    HealthCheck,
    HealthDay,
    MigraineSpan,
    MigraineTrend,
    ReadinessData,
)
from ..sleep.service import SleepService
from .adapter import HealthAdapter
from .hints import hints, hm
from .readiness import readiness

log = logging.getLogger(__name__)

BACKFILL_MARKER = "health.backfill_done"
PRESSURE_MARKER = "health.pressure_filled"
TREND_WEEKS = 13
BACKFILL_DAYS = 365
SYNC_HOURS = (9, 21)
#: What the watch is expected to report for a night, as stored and as named to the owner.
CHECKED = (
    ("sleep_minutes", "sleep duration"),
    ("sleep_quality", "sleep quality"),
    ("resting_hr", "resting HR"),
    ("body_battery", "body battery"),
    ("stress", "stress"),
)


class HealthService:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        adapter: HealthAdapter,
        weather: WeatherAdapter,
        sleep: SleepService,
        weights: dict[str, float],
    ) -> None:
        self.db = db
        self.clock = clock
        self.adapter = adapter
        self.weather = weather
        self.sleep = sleep
        self.weights = weights
        self.error: str | None = None

    # ── ingest ────────────────────────────────────────────────────────────────

    def _merge(self, day: str, values: dict) -> None:
        row = self.db.one("SELECT body FROM health_days WHERE day = ?", (day,))
        body = json.loads(row["body"]) if row else {"day": day}
        body.update({k: v for k, v in values.items() if v is not None})
        self.db.run(
            "INSERT INTO health_days (day, body) VALUES (?, ?) "
            "ON CONFLICT(day) DO UPDATE SET body = excluded.body",
            (day, json.dumps(body)),
        )

    async def sync(self, start: date, end: date) -> int:
        records = await self.adapter.fetch(start, end)
        for record in records:
            self._merge(record.day.day, record.day.model_dump(exclude={"day", "migraine"}))
            if record.sleep_start and record.sleep_end:
                self.sleep.retro_correct(
                    date.fromisoformat(record.day.day),
                    self.clock.local(record.sleep_start),
                    self.clock.local(record.sleep_end),
                )
        return len(records)

    def due_slot(self) -> str | None:
        """The twice-daily slot that has not run yet, if any."""
        now = self.clock.now()
        passed = [h for h in SYNC_HOURS if now.hour >= h]
        if not passed:
            return None
        slot = f"{now.date().isoformat()}-{passed[-1]}"
        return None if self.db.get("health.last_slot") == slot else slot

    async def scheduled_sync(self) -> bool:
        slot = self.due_slot()
        if not slot:
            return False
        # Marked before pulling: a failing account is not retried every minute.
        self.db.put("health.last_slot", slot)
        today = self.clock.now().date()
        try:
            await self.backfill()
            await self.sync(today - timedelta(days=2), today)
            self.db.put("health.last_sync", iso(self.clock.now()))
            self.error = None
        except Unconfigured:
            return False
        except SourceError as error:
            self.error = str(error)
            log.warning("%s", error)
            return False
        return True

    async def backfill(self) -> bool:
        """One time only, guarded by a persisted marker."""
        if self.db.get(BACKFILL_MARKER):
            return False
        today = self.clock.now().date()
        await self.sync(today - timedelta(days=BACKFILL_DAYS), today)
        self.db.put(BACKFILL_MARKER, iso(self.clock.now()))
        return True

    async def capture_pressure(self) -> bool:
        """Once per logging day."""
        day = logging_day(self.clock.now()).isoformat()
        row = self.db.one("SELECT body FROM health_days WHERE day = ?", (day,))
        if row and json.loads(row["body"]).get("pressure_hpa") is not None:
            return False
        try:
            weather = await self.weather.current()
        except (Unconfigured, SourceError):
            return False
        self._merge(day, {"pressure_hpa": weather.pressure_hpa})
        return True

    async def backfill_pressure(self) -> int:
        """Fills past days that have no pressure. Tried once per logging day."""
        today = logging_day(self.clock.now()).isoformat()
        if self.db.get(PRESSURE_MARKER) == today or self.weather.mode == "unconfigured":
            return 0
        # Marked before asking: a service that is down is not asked again every minute.
        self.db.put(PRESSURE_MARKER, today)
        try:
            history = await self.weather.pressure_history()
        except (Unconfigured, SourceError) as error:
            log.warning("%s", error)
            return 0
        have = {
            r["day"]
            for r in self.db.all("SELECT day, body FROM health_days")
            if json.loads(r["body"]).get("pressure_hpa") is not None
        }
        missing = {d: v for d, v in history.items() if d < today and d not in have}
        for day, value in missing.items():
            self._merge(day, {"pressure_hpa": value})
        return len(missing)

    # ── reads ─────────────────────────────────────────────────────────────────

    def days(self, count: int = 90) -> list[HealthDay]:
        """Oldest first, with readiness and the migraine check-in attached."""
        end = logging_day(self.clock.now())
        start = end - timedelta(days=count + 30)
        rows = self.db.all(
            "SELECT body FROM health_days WHERE day >= ? AND day <= ? ORDER BY day",
            (start.isoformat(), end.isoformat()),
        )
        answers = {
            r["day"]: r["value"] == "yes"
            for r in self.db.all("SELECT day, value FROM checkins WHERE question_id = 'migraine'")
        }
        all_days = [HealthDay(**json.loads(r["body"])) for r in rows]
        for index, day in enumerate(all_days):
            day.migraine = answers.get(day.day)
            day.readiness = readiness(day, all_days[:index], self.weights)[0]
        cutoff = (end - timedelta(days=count - 1)).isoformat()
        return [d for d in all_days if d.day >= cutoff]

    def migraine_trend(self) -> MigraineTrend:
        """Counted from the check-ins. A day with no answer counts as neither."""
        end = logging_day(self.clock.now())
        answers = {
            r["day"]: r["value"] == "yes"
            for r in self.db.all("SELECT day, value FROM checkins WHERE question_id = 'migraine'")
        }

        def span(last: date, length: int) -> MigraineSpan:
            first = last - timedelta(days=length - 1)
            found = [v for d, v in answers.items() if first.isoformat() <= d <= last.isoformat()]
            return MigraineSpan(start=first.isoformat(), migraines=sum(found), answered=len(found))

        return MigraineTrend(
            weeks=[span(end - timedelta(weeks=n), 7) for n in reversed(range(TREND_WEEKS))],
            last_30=span(end, 30),
            previous_30=span(end - timedelta(days=30), 30),
        )

    def today(self) -> ReadinessData:
        """The most recent night: today's logging day is still being lived."""
        days = self.days(90)
        slept = [d for d in days if d.sleep_minutes is not None]
        if not slept:
            _, parts = readiness(HealthDay(day=""), [], self.weights)
            return ReadinessData(
                day=logging_day(self.clock.now()).isoformat(),
                score=None,
                components=parts,
                trend=[],
            )
        latest = slept[-1]
        _, parts = readiness(latest, [d for d in days if d.day < latest.day], self.weights)
        return ReadinessData(
            day=latest.day,
            score=latest.readiness,
            components=parts,
            sleep_minutes=latest.sleep_minutes,
            sleep_quality=latest.sleep_quality,
            trend=[d.readiness for d in slept[-14:]],
        )

    @staticmethod
    def correlations(days: list[HealthDay]) -> list[Correlation]:
        answered = [d for d in days if d.migraine is not None]

        def rate(label: str, group: list[HealthDay]) -> Bar:
            value = mean(1.0 if d.migraine else 0.0 for d in group) * 100 if group else 0.0
            return Bar(label=f"{label} (n={len(group)})", value=round(value, 1))

        slept = [d for d in answered if d.sleep_minutes is not None]
        by_sleep = [
            rate("under 6h", [d for d in slept if d.sleep_minutes < 360]),  # type: ignore[operator]
            rate("6h to 7h", [d for d in slept if 360 <= d.sleep_minutes < 420]),  # type: ignore[operator]
            rate("7h and over", [d for d in slept if d.sleep_minutes >= 420]),  # type: ignore[operator]
        ]
        by_date = {d.day: d for d in days}
        swings: list[tuple[float, HealthDay]] = []
        for day in answered:
            previous = by_date.get((date.fromisoformat(day.day) - timedelta(days=1)).isoformat())
            if previous and previous.pressure_hpa is not None and day.pressure_hpa is not None:
                swings.append((abs(day.pressure_hpa - previous.pressure_hpa), day))
        by_swing = [
            rate("swing under 3 hPa", [d for s, d in swings if s < 3]),
            rate("3 to 6 hPa", [d for s, d in swings if 3 <= s < 6]),
            rate("6 hPa and over", [d for s, d in swings if s >= 6]),
        ]
        note = "Share of answered days with a migraine. Unanswered days are left out."
        return [
            Correlation(
                id="sleep",
                title="Migraine and sleep",
                groups=by_sleep,
                days_with_data=len(slept),
                note=note,
            ),
            Correlation(
                id="pressure",
                title="Migraine and pressure swings",
                groups=by_swing,
                days_with_data=len(swings),
                note=note,
            ),
        ]

    def daily_check(self) -> HealthCheck:
        """Did last night arrive? Read from what is stored; Garmin is not called."""
        now = self.clock.now()
        night = logging_day(now) - timedelta(days=1)
        row = self.db.one("SELECT body FROM health_days WHERE day = ?", (night.isoformat(),))
        body = json.loads(row["body"]) if row else {}
        missing = [name for key, name in CHECKED if body.get(key) is None]

        def found(state: str, statement: str, names: list[str] | None = None) -> HealthCheck:
            return HealthCheck.model_validate(
                {
                    "state": state,
                    "night": night.isoformat(),
                    "missing": names or [],
                    "statement": statement,
                }
            )

        if self.adapter.mode == "unconfigured":
            return found("unconfigured", "No watch is connected.")
        if self.error:
            return found("failed", "The last Garmin sync failed.")
        if not missing:
            return found("complete", f"Last night arrived: {hm(body['sleep_minutes'])} of sleep.")
        if len(missing) < len(CHECKED):
            return found(
                "partial", f"Last night is incomplete. Not reported: {', '.join(missing)}.", missing
            )
        # The first sync that can carry a night is the one on the morning it ends.
        due = datetime.combine(night + timedelta(days=1), time(SYNC_HOURS[0]), self.clock.tz)
        last = self.db.get("health.last_sync")
        if now < due or not last or parse_iso(last) < due:
            return found("waiting", f"Waiting for the {SYNC_HOURS[0]}:00 AM sync.", missing)
        return found("missing", "The sync ran and last night is not in it.", missing)

    def overview(self) -> Health:
        days = self.days(90)
        status = "ok"
        if not any(d.sleep_minutes is not None for d in days):
            status = "unconfigured" if self.adapter.mode == "unconfigured" else "ok"
        if self.error:
            status = "error"
        return Health(
            status=status,  # type: ignore[arg-type]
            error=self.error,
            today=self.today(),
            weights=self.weights,
            days=days,
            hints=hints(days),
            correlations=self.correlations(days),
            migraine=self.migraine_trend(),
            last_sync=self.db.get("health.last_sync"),
            check=self.daily_check(),
        )
