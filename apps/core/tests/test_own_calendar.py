"""Sunny's own calendar: events as pages, repeats, the feed, and linked calendars beside it."""

from __future__ import annotations

import icalendar
import pytest
from pydantic import ValidationError
from sunny_os_core.adapters import SourceError
from sunny_os_core.adapters.calendar import CalendarAdapter, UnconfiguredCalendar
from sunny_os_core.pages.calendar import AllCalendars
from sunny_os_core.pages.store import PageRefused
from sunny_os_core.schemas import EventIn

from .conftest import at


@pytest.fixture
def own(core):
    core.pages.root.mkdir(parents=True)
    return core.own_calendar


def event(**given) -> EventIn:
    return EventIn.model_validate({"title": "Dentist", "start": "2026-11-12T15:00", **given})


def starts(own, first: str, last: str) -> list[str]:
    return [e.start[:16] for e in own.events(at(first), at(last))]


def test_an_event_is_a_page_with_its_times_on_top(own):
    page = own.add(event(end="2026-11-12T15:45", location="Main St: 4"), "You", "Bring the card.")
    assert page == "calendar/2026/2026-11-12 Dentist"
    assert own.store.page(page).text == (
        '---\nstart: "2026-11-12T15:00"\nend: "2026-11-12T15:45"\nwhere: "Main St: 4"\n---\n'
        "Bring the card.\n"
    )
    (found,) = own.events(at("2026-11-12 00:00"), at("2026-11-13 00:00"))
    assert (found.title, found.location, found.source, found.page) == (
        "Dentist",
        "Main St: 4",
        "sunny",
        page,
    )
    assert found.end == "2026-11-12T15:45:00-06:00"


def test_one_hour_when_no_end_is_given_and_whole_days_run_to_their_last_day(own):
    own.add(event(), "You")
    own.add(event(title="Trip", start="2026-11-20", end="2026-11-22"), "You")
    (hour,) = own.events(at("2026-11-12 00:00"), at("2026-11-13 00:00"))
    assert hour.end.startswith("2026-11-12T16:00")
    (trip,) = own.events(at("2026-11-22 12:00"), at("2026-11-22 13:00"))
    assert trip.all_day and trip.start.startswith("2026-11-20") and trip.end[:10] == "2026-11-23"
    assert own.events(at("2026-11-23 01:00"), at("2026-11-23 02:00")) == []


def test_repeats_keep_their_local_hour_and_stop(own):
    page = own.add(event(start="2026-10-28T09:00", repeat="weekly", until="2026-11-18"), "You")
    # The clocks go back on 1 November, and the event stays at nine.
    assert starts(own, "2026-10-25 00:00", "2026-12-31 00:00") == [
        "2026-10-28T09:00",
        "2026-11-04T09:00",
        "2026-11-11T09:00",
        "2026-11-18T09:00",
    ]
    own.skip(page, at("2026-11-04 00:00").date(), "You")
    assert "2026-11-04T09:00" not in starts(own, "2026-10-25 00:00", "2026-12-31 00:00")


@pytest.mark.parametrize(
    ("repeat", "expected"),
    [
        ("daily", ["12", "13", "14", "15", "16", "17", "18"]),
        ("weekdays", ["12", "13", "16", "17", "18"]),
        ("every 2 weeks", ["12"]),
        ("monthly", ["12"]),
    ],
)
def test_kinds_of_repeat(own, repeat, expected):
    own.add(event(repeat=repeat), "You")
    found = starts(own, "2026-11-12 00:00", "2026-11-19 00:00")
    assert [s[8:10] for s in found] == expected


def test_changing_an_event_keeps_its_notes_and_follows_its_day(own):
    page = own.add(event(), "You", "Bring the card.")
    moved = own.change(page, event(title="Dentist again", start="2027-01-04T08:30"), "You")
    assert moved == "calendar/2027/2027-01-04 Dentist again"
    assert own.store.page(moved).text.endswith("Bring the card.\n")
    assert own.detail(moved).start == "2027-01-04T08:30"
    assert own.change(moved, event(title="Dentist again", start="2027-01-04T09:00"), "You") == moved


def test_an_ordinary_page_can_be_an_event(own):
    own.store.create("projects", "Launch", "---\nstart: 2026-11-15\n---\nGo.", "You")
    (found,) = own.events(at("2026-11-15 00:00"), at("2026-11-16 00:00"))
    assert found.title == "Launch" and found.all_day


def test_bad_times_are_refused_and_a_broken_page_hides_nothing_else(own):
    for bad in ({"end": "2026-11-12T14:00"}, {"end": "2026-11-13"}, {"start": "2026-02-30"}):
        with pytest.raises(PageRefused):
            own.add(event(**bad), "You")
    with pytest.raises(ValidationError):
        event(start="tomorrow")
    own.store.create("notes", "Odd", "---\nstart: next friday\n---\n", "You")
    own.add(event(), "You")
    assert len(own.events(at("2026-11-01 00:00"), at("2026-12-01 00:00"))) == 1
    with pytest.raises(PageRefused):
        own.detail("notes/Odd")


def test_a_title_may_hold_what_a_file_name_cannot(own):
    page = own.add(event(title="Call: Ana / Ben?"), "You")
    assert page.endswith("2026-11-12 Call Ana Ben")
    assert own.add(event(title="Call: Ana / Ben?"), "You").endswith("Call Ana Ben (2)")


def test_the_feed_needs_its_secret_and_names_no_pages(own, client, tokens):
    owner = tokens("web")
    own.add(event(title="Checkup", repeat="weekly"), "You", "Secret notes")
    assert client.get("/api/calendar/feed/None.ics").status_code == 404, "off until it is made"
    address = client.post("/api/calendar/feed", headers=owner).json()["path"]
    reply = client.get(address)
    assert reply.status_code == 200 and reply.headers["content-type"].startswith("text/calendar")
    parsed = icalendar.Calendar.from_ical(reply.content)
    (only,) = [e for e in parsed.walk("VEVENT") if str(e["SUMMARY"]) == "Checkup"]
    assert only["RRULE"]["FREQ"] == ["WEEKLY"]
    assert parsed.walk("VTIMEZONE")
    assert b"X-SUNNY-PAGE" not in reply.content
    client.post("/api/calendar/feed", headers=owner)
    assert client.get(address).status_code == 404, "a new address ends the old one"
    reader = tokens("kiosk")
    assert client.get("/api/calendar/feed", headers=reader).status_code == 403


class Broken(CalendarAdapter):
    async def events(self, start, end):
        raise SourceError("link 1: HTTP 500")


async def test_linked_calendars_show_beside_it(own, core, client, tokens):
    own.add(event(title="Checkup"), "You")
    day = (at("2026-11-12 00:00"), at("2026-11-13 00:00"))
    found = await AllCalendars(own, core.calendar).events(*day)
    assert {e.source for e in found} == {"sunny", "calendar"}
    alone = await AllCalendars(own, UnconfiguredCalendar()).events(*day)
    assert {e.source for e in alone} == {"sunny"}
    with pytest.raises(SourceError):
        await AllCalendars(own, Broken()).events(*day)

    core.calendar = Broken()
    core.tasks.add("Pay rent", "2026-11-12")
    page = client.get("/api/calendar?start=2026-11-12&days=1", headers=tokens("web")).json()
    assert "Checkup" in [e["title"] for e in page["events"]], "its own events still show"
    assert page["problem"] == "link 1: HTTP 500"
    assert "Pay rent" in [task["title"] for task in page["todos"]]


async def test_an_approved_block_can_be_taken_back_after_it_was_moved(core):
    card = core.debriefs.add_card(
        "suggestion",
        "Thu 9:00 AM-12:00 PM  Homework block",
        "",
        {"start": "2026-11-12T09:00:00-06:00", "end": "2026-11-12T12:00:00-06:00"},
    )
    core.debriefs.act(card, "approve")
    (block,) = core.own_calendar.events(at("2026-11-12 00:00"), at("2026-11-13 00:00"))
    moved = event(title="Reading", start="2026-11-14T10:00")
    core.own_calendar.change(block.page, moved, "You")
    # As after a restart, when nothing but the database remembers the move.
    core.pages._forwards.clear()
    core.debriefs.act(card, "revert")
    assert core.own_calendar.events(at("2026-11-12 00:00"), at("2026-11-16 00:00")) == []


async def test_blocks_approved_before_this_calendar_move_into_it(core):
    card = core.debriefs.add_card(
        "suggestion",
        "Thu 9:00 AM-12:00 PM  Homework block",
        "",
        {"start": "2026-11-12T09:00:00-06:00", "end": "2026-11-12T12:00:00-06:00"},
    )
    core.db.run(
        "INSERT INTO local_events (id, title, start_ts, end_ts, source) VALUES (?,?,?,?,?)",
        (card, "x", "2026-11-12T09:00:00-06:00", "2026-11-12T12:00:00-06:00", "suggestion"),
    )
    core.pages.root.mkdir(parents=True)
    core.debriefs.adopt_blocks()
    core.debriefs.adopt_blocks()
    found = core.own_calendar.events(at("2026-11-12 00:00"), at("2026-11-13 00:00"))
    assert [(e.title, e.start[11:16]) for e in found] == [("Homework block", "09:00")]
    assert core.db.all("SELECT * FROM local_events") == []
