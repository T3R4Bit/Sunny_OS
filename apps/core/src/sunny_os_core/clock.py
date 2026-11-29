"""Time source and the lived-day boundary.

Ported from Sunny V1 ``day_boundary.py``: a day does not start at midnight. Anything before 05:00
files against the previous date, and the evening brief becomes the default at 18:30.
"""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

DAY_BOUNDARY_HOUR = 5
EVENING_SWITCH = time(18, 30)


class Clock:
    def __init__(self, tz: ZoneInfo | None = None) -> None:
        self.tz = tz or ZoneInfo("UTC")

    def now(self) -> datetime:
        return datetime.now(self.tz)

    def local(self, moment: datetime) -> datetime:
        return moment.astimezone(self.tz)


class FakeClock(Clock):
    def __init__(self, start: datetime) -> None:
        super().__init__(start.tzinfo if isinstance(start.tzinfo, ZoneInfo) else ZoneInfo("UTC"))
        self._now = start if start.tzinfo else start.replace(tzinfo=self.tz)

    def now(self) -> datetime:
        return self._now

    def set(self, moment: datetime) -> None:
        self._now = moment if moment.tzinfo else moment.replace(tzinfo=self.tz)

    def advance(self, **kwargs: float) -> datetime:
        # Step in UTC so a DST change cannot skip or repeat time.
        self._now = (self._now.astimezone(UTC) + timedelta(**kwargs)).astimezone(self.tz)
        return self._now


def logging_day(moment: datetime) -> date:
    """The date a record made at ``moment`` (local time) belongs to."""
    day = moment.date()
    if moment.hour < DAY_BOUNDARY_HOUR:
        day -= timedelta(days=1)
    return day


def default_debrief_mode(moment: datetime) -> str:
    """Which debrief opens by default. An explicit request bypasses this."""
    if moment.hour < DAY_BOUNDARY_HOUR or moment.time() >= EVENING_SWITCH:
        return "night"
    return "morning"


def iso(moment: datetime) -> str:
    return moment.isoformat(timespec="seconds")


def clock12(at: datetime | time) -> str:
    """12-hour "9:30 AM", matching ``clockTime`` in the UI."""
    return f"{at.hour % 12 or 12}:{at.minute:02d} {'AM' if at.hour < 12 else 'PM'}"


def utc_iso(moment: datetime) -> str:
    """For stored times that are compared as text: one offset, so text order is time order."""
    return moment.astimezone(UTC).isoformat(timespec="seconds")


def parse_iso(value: str) -> datetime:
    return datetime.fromisoformat(value)
