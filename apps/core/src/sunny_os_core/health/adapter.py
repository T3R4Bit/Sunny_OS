"""Garmin ingest through ``garminconnect``. Pulled twice a day, never polled."""

from __future__ import annotations

import abc
import asyncio
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from ..adapters import SourceError, Unconfigured
from ..adapters.weather import fixture_pressure
from ..clock import Clock
from ..schemas import HealthDay


@dataclass
class DayRecord:
    day: HealthDay
    sleep_start: datetime | None = None
    sleep_end: datetime | None = None


class HealthAdapter(abc.ABC):
    mode = "real"

    @abc.abstractmethod
    async def fetch(self, start: date, end: date) -> list[DayRecord]: ...


class UnconfiguredHealth(HealthAdapter):
    mode = "unconfigured"

    async def fetch(self, start: date, end: date) -> list[DayRecord]:
        raise Unconfigured("Set GARMIN_EMAIL and GARMIN_PASSWORD")


def _int(value: Any) -> int | None:
    return int(value) if isinstance(value, int | float) and value >= 0 else None


def parse_garmin(day: date, sleep: dict, stats: dict, metrics: Any, status: Any) -> DayRecord:
    """Garmin's wellness day D holds the night that ended on D, so it files under D - 1."""
    summary = (sleep or {}).get("dailySleepDTO") or {}
    seconds = summary.get("sleepTimeSeconds")
    quality = ((summary.get("sleepScores") or {}).get("overall") or {}).get("value")
    vo2 = None
    if isinstance(metrics, list) and metrics:
        vo2 = (metrics[0].get("generic") or {}).get("vo2MaxPreciseValue")
    load = None
    latest = ((status or {}).get("mostRecentTrainingLoadBalance") or {}).get(
        "metricsTrainingLoadBalanceDTOMap"
    ) or {}
    for entry in latest.values():
        parts = [
            entry.get(k)
            for k in ("monthlyLoadAerobicLow", "monthlyLoadAerobicHigh", "monthlyLoadAnaerobic")
        ]
        if any(p is not None for p in parts):
            load = sum(p or 0 for p in parts) / 28
            break

    def stamp(key: str) -> datetime | None:
        value = summary.get(key)
        return datetime.fromtimestamp(value / 1000, UTC) if value else None

    return DayRecord(
        HealthDay(
            day=(day - timedelta(days=1)).isoformat(),
            sleep_minutes=int(seconds // 60) if seconds else None,
            sleep_quality=_int(quality),
            stress=_int((stats or {}).get("averageStressLevel")),
            body_battery=_int((stats or {}).get("bodyBatteryHighestValue")),
            resting_hr=_int((stats or {}).get("restingHeartRate")),
            vo2max=float(vo2) if vo2 else None,
            training_load=round(load, 1) if load else None,
        ),
        stamp("sleepStartTimestampGMT"),
        stamp("sleepEndTimestampGMT"),
    )


class GarminHealth(HealthAdapter):
    def __init__(self, email: str, password: str, tokenstore: str) -> None:
        self.email = email
        self.password = password
        self.tokenstore = tokenstore

    def _fetch(self, start: date, end: date) -> list[DayRecord]:
        from garminconnect import Garmin

        client = Garmin(self.email, self.password)
        client.login(self.tokenstore or None)
        out = []
        day = start
        while day <= end:
            text = day.isoformat()
            out.append(
                parse_garmin(
                    day,
                    client.get_sleep_data(text),
                    client.get_stats(text),
                    client.get_max_metrics(text),
                    client.get_training_status(text),
                )
            )
            day += timedelta(days=1)
        return out

    async def fetch(self, start: date, end: date) -> list[DayRecord]:
        try:
            return await asyncio.to_thread(self._fetch, start, end)
        except Exception as error:
            raise SourceError(f"Garmin pull failed: {type(error).__name__}") from None


class FixtureHealth(HealthAdapter):
    mode = "fixture"

    def __init__(self, clock: Clock) -> None:
        self.clock = clock

    def day(self, wellness: date) -> DayRecord:
        night = wellness - timedelta(days=1)
        n = night.toordinal()
        pressure = fixture_pressure(n)
        swing = abs(pressure - fixture_pressure(n - 1))
        migraine = swing > 5.5 or n % 17 == 0
        minutes = 400 + (n * 53 % 110) - 40 - (70 if migraine else 0)
        end = datetime.combine(wellness, time(7, 10), self.clock.tz) + timedelta(
            minutes=n * 13 % 40 - 20
        )
        return DayRecord(
            HealthDay(
                day=night.isoformat(),
                sleep_minutes=minutes,
                sleep_quality=min(96, max(40, minutes // 6 + n % 11 - 4)),
                stress=24 + n * 29 % 31,
                body_battery=min(98, max(25, minutes // 6 + n * 7 % 17 - 6)),
                resting_hr=52 + n * 11 % 7 + (3 if migraine else 0),
                vo2max=round(46.0 + (n % 90) / 60, 1),
                training_load=round(40 + n * 19 % 45, 1),
            ),
            end - timedelta(minutes=minutes + 12),
            end,
        )

    async def fetch(self, start: date, end: date) -> list[DayRecord]:
        today = self.clock.now().date()
        out = []
        day = start
        while day <= min(end, today):
            out.append(self.day(day))
            day += timedelta(days=1)
        return out
