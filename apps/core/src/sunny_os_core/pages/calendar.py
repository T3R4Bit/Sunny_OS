"""Sunny's own calendar. An event is a page with a ``start`` property, so it holds notes as well,
and Obsidian or an agent can read and change it like any other page.

    ---
    start: 2026-12-20T14:00
    end: 2026-12-20T15:00
    where: Main Street 4
    repeat: weekly
    until: 2027-03-01
    skip: ["2026-12-27"]
    ---

Times are the owner's local time. A date alone is a whole day, and ``end`` is then the last day.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
import secrets
import threading
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import icalendar
import recurring_ical_events
from pydantic import ValidationError

from ..adapters import Unconfigured
from ..adapters.calendar import CalendarAdapter
from ..clock import Clock, iso
from ..db import Database
from ..schemas import CalendarEvent, EventDetail, EventIn
from . import text as t
from .paths import CALENDAR, generated, join, name_of
from .store import PageRefused, PageStore

log = logging.getLogger(__name__)

FEED_KEY = "calendar.feed"
RULES: dict[str, dict[str, Any]] = {
    "daily": {"FREQ": "DAILY"},
    "weekdays": {"FREQ": "WEEKLY", "BYDAY": ["MO", "TU", "WE", "TH", "FR"]},
    "weekly": {"FREQ": "WEEKLY"},
    "every 2 weeks": {"FREQ": "WEEKLY", "INTERVAL": 2},
    "monthly": {"FREQ": "MONTHLY"},
    "yearly": {"FREQ": "YEARLY"},
}
PAGE = "X-SUNNY-PAGE"
_DATED = re.compile(r"\d{4}-\d{2}-\d{2} (?=\S)")


class BadEvent(ValueError):
    """Says what is wrong with an event's times."""


def _moment(value: str) -> date | datetime:
    """``2026-12-20`` or ``2026-12-20T14:00``, as a person may also type it, with a space."""
    value = value.strip().replace(" ", "T", 1)
    try:
        if len(value) == 10:
            return date.fromisoformat(value)
        return datetime.fromisoformat(value).replace(tzinfo=None, second=0, microsecond=0)
    except ValueError as error:
        raise BadEvent(f"{value} is not a date or a time.") from error


def event_title(page: str) -> str:
    """An event's name: its page's, without the date that keeps the file names apart."""
    return _DATED.sub("", name_of(page), count=1)


def span(start: str, end: str | None) -> tuple[date | datetime, date | datetime]:
    """The first moment, and the one just after the last. A whole day ends the day after."""
    begin = _moment(start)
    finish = _moment(end) if end else None
    if not isinstance(begin, datetime):
        last = finish.date() if isinstance(finish, datetime) else finish or begin
        if last < begin:
            raise BadEvent("The event ends before it starts.")
        return begin, last + timedelta(days=1)
    if finish is None:
        return begin, begin + timedelta(hours=1)
    if not isinstance(finish, datetime):
        raise BadEvent("An event that starts at a time also ends at one.")
    if finish < begin:
        raise BadEvent("The event ends before it starts.")
    return begin, finish


class SunnyCalendar:
    """Methods read the index and may write pages, so callers run them in a thread."""

    def __init__(self, store: PageStore, db: Database, clock: Clock) -> None:
        self.store = store
        self.db = db
        self.clock = clock
        self._lock = threading.Lock()
        self._built: tuple[int, icalendar.Calendar] | None = None

    # ── reading ───────────────────────────────────────────────────────────────

    def _calendar(self) -> icalendar.Calendar:
        """Every event as iCalendar data, built again only when pages have changed."""
        with self._lock:
            revision = self.store.revision
            if self._built and self._built[0] == revision:
                return self._built[1]
            out = icalendar.Calendar()
            out.add("prodid", "-//Sunny OS//Calendar//EN")
            out.add("version", "2.0")
            out.add("x-wr-calname", "Sunny")
            rows = self.db.all(
                "SELECT path, props, summary, updated_at FROM pages WHERE props LIKE '%\"start\"%'"
            )
            for row in rows:
                props = json.loads(row["props"])
                if generated(row["path"]) or not t.words(props.get("start")):
                    continue
                try:
                    out.add_component(self._entry(row, props))
                except ValueError:
                    log.warning("an event page has dates that cannot be read")
            self._built = (revision, out)
            return out

    def _entry(self, row: dict, props: t.Props) -> icalendar.Event:
        begin, finish = span(t.words(props["start"]), t.words(props.get("end")) or None)
        timed = isinstance(begin, datetime)

        def local(value: date | datetime) -> date | datetime:
            return value.replace(tzinfo=self.clock.tz) if isinstance(value, datetime) else value

        event = icalendar.Event()
        event.add("uid", hashlib.sha256(row["path"].encode()).hexdigest()[:24] + "@sunny-os")
        event.add("summary", event_title(row["path"]))
        event.add("dtstart", local(begin))
        event.add("dtend", local(finish))
        event.add("dtstamp", datetime.fromisoformat(row["updated_at"]).astimezone(UTC))
        event.add(PAGE, row["path"])
        if where := t.words(props.get("where")):
            event.add("location", where)
        if row["summary"]:
            event.add("description", row["summary"])
        if rule := RULES.get(t.words(props.get("repeat"))):
            rule = dict(rule)
            if until := t.words(props.get("until")):
                last = date.fromisoformat(until[:10])
                rule["UNTIL"] = (
                    datetime.combine(last, time(23, 59), self.clock.tz).astimezone(UTC)
                    if timed
                    else last
                )
            event.add("rrule", rule)
            for skipped in t.items(props.get("skip")):
                day = date.fromisoformat(skipped[:10])
                event.add(
                    "exdate",
                    local(datetime.combine(day, begin.time()))
                    if isinstance(begin, datetime)
                    else day,
                )
        return event

    def events(self, start: datetime, end: datetime) -> list[CalendarEvent]:
        out = []
        for item in recurring_ical_events.of(self._calendar()).between(start, end):
            begin, finish = item["DTSTART"].dt, item["DTEND"].dt
            all_day = not isinstance(begin, datetime)
            page = str(item[PAGE])
            out.append(
                CalendarEvent(
                    id=f"{item['UID']}-{begin.isoformat()}",
                    title=str(item["SUMMARY"]),
                    start=iso(self._local(begin)),
                    end=iso(self._local(finish)),
                    location=str(item["LOCATION"]) if item.get("LOCATION") else None,
                    source="sunny",
                    all_day=all_day,
                    page=page,
                )
            )
        return sorted(out, key=lambda e: (e.start, e.title))

    def _local(self, value: date | datetime) -> datetime:
        if isinstance(value, datetime):
            return value.astimezone(self.clock.tz)
        return datetime.combine(value, time(0), self.clock.tz)

    def detail(self, page: str) -> EventDetail:
        found = self.store.page(page)
        props, _ = t.split(found.text)
        start = t.words(props.get("start")).replace(" ", "T", 1)
        if not start:
            raise PageRefused("That page is not an event.")
        repeat = t.words(props.get("repeat"))
        try:
            return EventDetail.model_validate(
                {
                    "page": found.path,
                    "title": event_title(found.path),
                    "start": start[:16],
                    "end": t.words(props.get("end")).replace(" ", "T", 1)[:16] or None,
                    "location": t.words(props.get("where"))[:200],
                    "repeat": repeat if repeat in RULES else "",
                    "until": t.words(props.get("until"))[:10] or None,
                }
            )
        except ValidationError as error:
            raise PageRefused(
                "The times on that page cannot be read. Open it and fix them."
            ) from error

    # ── writing ───────────────────────────────────────────────────────────────

    @staticmethod
    def _props(event: EventIn) -> dict[str, str | list[str] | None]:
        try:
            span(event.start, event.end)
        except BadEvent as error:
            raise PageRefused(str(error)) from error
        return {
            "start": event.start,
            "end": event.end,
            "where": event.location.strip() or None,
            "repeat": event.repeat or None,
            "until": event.until.isoformat() if event.until and event.repeat else None,
        }

    def add(self, event: EventIn, author: str, notes: str = "") -> str:
        """Keeps a new event as a page in the calendar folder, by year. Returns the page."""
        folder = join(CALENDAR, event.start[:4])
        text = t.with_props(notes.strip() + "\n" if notes.strip() else "", self._props(event))
        return self.store.create(folder, self._free(folder, event), text, author).path

    def _free(self, folder: str, event: EventIn) -> str:
        """A page name for an event that no other page in the folder has."""
        # A title may hold characters a file name cannot.
        title = " ".join("".join(" " if c in '<>:"/\\|?*[]#^' else c for c in event.title).split())
        name = f"{event.start[:10]} {title.rstrip('.')[:70].rstrip() or 'Event'}"
        for number in range(1, 100):
            final = name if number == 1 else f"{name} ({number})"
            if not self.store.exists(join(folder, final)):
                return final
        raise PageRefused("There are too many events with this name on that day.")

    def change(self, page: str, event: EventIn, author: str) -> str:
        """Sets the times, and the name when it changed. The notes stay as they are."""
        found = self.detail(page)
        saved = self.store.set_props(found.page, self._props(event), author)
        path = saved.page.path
        if (event.title, event.start[:10]) == (found.title, found.start[:10]):
            return path
        if not _DATED.match(name_of(path)):
            # A page that became an event keeps its own name and place.
            return self.store.move(path, None, event.title, None, author)
        folder = join(CALENDAR, event.start[:4])
        return self.store.move(path, folder, self._free(folder, event), None, author)

    def skip(self, page: str, day: date, author: str) -> None:
        found = self.store.page(page)
        props, _ = t.split(found.text)
        if t.words(props.get("repeat")) not in RULES:
            raise PageRefused("That event does not repeat.")
        skipped = sorted({*t.items(props.get("skip")), day.isoformat()})
        self.store.set_props(found.path, {"skip": skipped}, author)

    # ── the feed for other calendar apps ──────────────────────────────────────

    def feed_secret(self) -> str | None:
        return self.db.get(FEED_KEY)

    def new_feed(self) -> str:
        """Makes a new address. The old one stops working."""
        secret = secrets.token_urlsafe(32)
        self.db.put(FEED_KEY, secret)
        return secret

    def stop_feed(self) -> None:
        self.db.put(FEED_KEY, None)

    def feed(self, secret: str) -> bytes | None:
        wanted = self.feed_secret()
        if not wanted or not secrets.compare_digest(secret.encode(), wanted.encode()):
            return None
        out = icalendar.Calendar.from_ical(self._calendar().to_ical())
        for event in out.walk("VEVENT"):
            event.pop(PAGE, None)
        out.add_missing_timezones()
        return out.to_ical()


class AllCalendars(CalendarAdapter):
    """Sunny's own events together with those of the linked calendars."""

    def __init__(self, own: SunnyCalendar, linked: CalendarAdapter) -> None:
        self.own = own
        self.linked = linked
        self.mode = linked.mode

    async def events(self, start: datetime, end: datetime) -> list[CalendarEvent]:
        own = await asyncio.to_thread(self.own.events, start, end)
        try:
            linked = await self.linked.events(start, end)
        except Unconfigured:
            linked = []
        return sorted([*own, *linked], key=lambda e: e.start)
