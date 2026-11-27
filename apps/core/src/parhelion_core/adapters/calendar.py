"""Calendar events from secret iCal URLs (read-only)."""

from __future__ import annotations

import abc
from datetime import date, datetime, time, timedelta

import httpx
import icalendar
import recurring_ical_events

from ..clock import Clock, iso
from ..schemas import CalendarEvent
from . import SourceError, Unconfigured


class CalendarAdapter(abc.ABC):
    mode = "real"

    @abc.abstractmethod
    async def events(self, start: datetime, end: datetime) -> list[CalendarEvent]: ...


class UnconfiguredCalendar(CalendarAdapter):
    mode = "unconfigured"

    async def events(self, start: datetime, end: datetime) -> list[CalendarEvent]:
        raise Unconfigured("Set PARHELION_ICS_URLS")


class IcsCalendar(CalendarAdapter):
    def __init__(self, urls: list[str], clock: Clock) -> None:
        self.urls = urls
        self.clock = clock

    def parse(self, text: str, start: datetime, end: datetime) -> list[CalendarEvent]:
        calendar = icalendar.Calendar.from_ical(text)
        out = []
        for item in recurring_ical_events.of(calendar).between(start, end):
            begin = item["DTSTART"].dt
            finish = item.get("DTEND").dt if item.get("DTEND") else begin
            out.append(
                CalendarEvent(
                    id=f"{item.get('UID')}-{begin.isoformat()}",
                    title=str(item.get("SUMMARY") or "Busy"),
                    start=iso(self._local(begin)),
                    end=iso(self._local(finish)),
                    location=str(item["LOCATION"]) if item.get("LOCATION") else None,
                )
            )
        return out

    def _local(self, value: date | datetime) -> datetime:
        if isinstance(value, datetime):
            return (
                value.astimezone(self.clock.tz)
                if value.tzinfo
                else value.replace(tzinfo=self.clock.tz)
            )
        return datetime.combine(value, time(0), self.clock.tz)

    async def events(self, start: datetime, end: datetime) -> list[CalendarEvent]:
        out: list[CalendarEvent] = []
        try:
            async with httpx.AsyncClient(timeout=20, follow_redirects=True) as client:
                for url in self.urls:
                    response = await client.get(url)
                    response.raise_for_status()
                    out.extend(self.parse(response.text, start, end))
        except (httpx.HTTPError, ValueError) as error:
            # Never include the URL: it is the credential.
            raise SourceError(f"calendar fetch failed: {type(error).__name__}") from None
        return sorted(out, key=lambda e: e.start)


class FixtureCalendar(CalendarAdapter):
    mode = "fixture"

    #: weekday numbers, start, minutes, title, location
    PLAN = (
        ((0, 2, 4), time(9, 30), 75, "ACCT 2100", "Coles 112"),
        ((1, 3), time(11, 0), 75, "MEEN 3100", "ETB 1020"),
        ((0, 1, 2, 3, 4, 5, 6), time(16, 30), 60, "Gym", None),
        ((1, 3), time(19, 0), 90, "FSAE team meeting", "Shop"),
        ((5,), time(10, 0), 180, "FSAE shop block", "Shop"),
    )

    def __init__(self, clock: Clock) -> None:
        self.clock = clock

    async def events(self, start: datetime, end: datetime) -> list[CalendarEvent]:
        out = []
        day = start.date()
        while day <= end.date():
            for index, (weekdays, at, minutes, title, where) in enumerate(self.PLAN):
                begin = datetime.combine(day, at, self.clock.tz)
                finish = begin + timedelta(minutes=minutes)
                if day.weekday() in weekdays and finish >= start and begin <= end:
                    out.append(
                        CalendarEvent(
                            id=f"fx-{day.isoformat()}-{index}",
                            title=title,
                            start=iso(begin),
                            end=iso(finish),
                            location=where,
                        )
                    )
            day += timedelta(days=1)
        return sorted(out, key=lambda e: e.start)
