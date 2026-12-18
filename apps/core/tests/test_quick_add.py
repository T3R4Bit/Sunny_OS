"""Quick add: the time in a typed line, and notes kept in the inbox."""

from __future__ import annotations

import pytest
from sunny_os_core.reminders.phrase import spot

from .conftest import at

NOW = at("2026-11-10 12:00")  # a Tuesday


@pytest.mark.parametrize(
    ("text", "title", "start", "end", "timed"),
    [
        ("Lunch with Ana friday 1pm", "Lunch with Ana", "2026-11-13 13:00", None, True),
        ("Lunch friday 1pm to 2:30pm", "Lunch", "2026-11-13 13:00", "2026-11-13 14:30", True),
        ("Shop friday 11-1pm", "Shop", "2026-11-13 11:00", "2026-11-13 13:00", True),
        ("Standup tomorrow at 9", "Standup", "2026-11-11 09:00", None, True),
        ("Pay rent on dec 1", "Pay rent", "2026-12-01 09:00", None, False),
        ("Renew permit by friday", "Renew permit", "2026-11-13 09:00", None, False),
        ("tomorrow at 3pm call the bank", "call the bank", "2026-11-11 15:00", None, True),
        ("Check the oven in 20 minutes", "Check the oven", "2026-11-10 12:20", None, True),
    ],
)
def test_the_time_is_taken_out_of_the_line(text, title, start, end, timed):
    found = spot(text, NOW)
    assert found and (found.title, found.start, found.timed) == (title, at(start), timed)
    assert found.end == (at(end) if end else None)


@pytest.mark.parametrize(
    "text",
    ["Read chapter 9", "Buy 2 ropes", "Email Ana", "friday", "Order part 10-4", "", "x " * 60],
)
def test_lines_without_a_time_are_left_whole(text):
    assert spot(text, NOW) is None


def test_notes_go_to_the_inbox_by_day(client, core, tokens):
    owner = tokens("web")
    for text in ("Try a wider wheel", "Two lines\nof thought"):
        assert client.post("/api/pages/capture", json={"text": text}, headers=owner).json() == {
            "path": "Inbox"
        }
    assert core.pages.page("Inbox").text == (
        "## 2026-11-10\n\n- 12:00 Try a wider wheel\n- 12:00 Two lines\n  of thought\n"
    )
    assert client.post("/api/pages/capture", json={"text": " "}, headers=owner).status_code == 422
    reader = {"Authorization": f"Bearer {core.auth.create('r', ['read'])[1]}"}
    assert client.post("/api/pages/capture", json={"text": "x"}, headers=reader).status_code == 403


def test_a_late_night_thought_belongs_to_the_day_that_is_ending(core, clock):
    core.pages.root.mkdir(parents=True)
    clock.set(at("2026-11-11 02:30"))
    core.pages.capture("Cannot sleep", "You")
    assert core.pages.page("Inbox").text == "## 2026-11-10\n\n- 02:30 Cannot sleep\n"


def test_reading_a_line_changes_nothing(client, core, tokens):
    owner = tokens("web")
    before = len(core.pages.rows())

    def read(text: str) -> dict:
        return client.post("/api/calendar/read", json={"text": text}, headers=owner).json()

    assert read("Dentist friday 3pm-4pm") == {
        "title": "Dentist",
        "start": "2026-11-13T15:00",
        "end": "2026-11-13T16:00",
    }
    assert read("Pay rent dec 1") == {"title": "Pay rent", "start": "2026-12-01", "end": None}
    assert read("Email Ana") == {"title": "Email Ana", "start": None, "end": None}
    assert len(core.pages.rows()) == before
