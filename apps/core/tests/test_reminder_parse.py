"""The natural-language time parser: deterministic, strict, and right across clock changes."""

from datetime import UTC, datetime, timedelta

import pytest
from sunny_os_core.reminders.parse import ParseError, parse_when

from .conftest import at

#: A Tuesday, away from any clock change.
NOON = "2026-11-10 12:00"
LATE = "2026-11-10 23:30"
SMALL_HOURS = "2026-11-11 01:00"


def read(text: str, now: str = NOON) -> str:
    return f"{parse_when(text, at(now)).when:%Y-%m-%d %H:%M}"


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("in 20 minutes", "2026-11-10 12:20"),
        ("In 20 Minutes.", "2026-11-10 12:20"),
        ("in twenty five minutes", "2026-11-10 12:25"),
        ("in 1 minute", "2026-11-10 12:01"),
        ("in 90 min", "2026-11-10 13:30"),
        ("in an hour", "2026-11-10 13:00"),
        ("in half an hour", "2026-11-10 12:30"),
        ("in a quarter hour", "2026-11-10 12:15"),
        ("in an hour and a half", "2026-11-10 13:30"),
        ("in 1.5 hours", "2026-11-10 13:30"),
        ("in 2 hours 15 mins", "2026-11-10 14:15"),
        ("in 1 hour and 30 minutes", "2026-11-10 13:30"),
        ("45 minutes from now", "2026-11-10 12:45"),
        ("2 days from now", "2026-11-12 12:00"),
        ("in 2 weeks", "2026-11-24 12:00"),
        ("tomorrow at 7", "2026-11-11 07:00"),
        ("tomorrow 7", "2026-11-11 07:00"),
        ("tomorrow at 3", "2026-11-11 15:00"),
        ("tomorrow at 7pm", "2026-11-11 19:00"),
        ("7 p.m. tomorrow", "2026-11-11 19:00"),
        ("tomorrow at 07:30", "2026-11-11 07:30"),
        ("tomorrow morning", "2026-11-11 09:00"),
        ("tomorrow night at 8", "2026-11-11 20:00"),
        ("day after tomorrow at 10", "2026-11-12 10:00"),
        ("at 7", "2026-11-10 19:00"),
        ("at 3", "2026-11-10 15:00"),
        ("at 730", None),
        ("at 7:30", "2026-11-10 19:30"),
        ("seven pm", "2026-11-10 19:00"),
        ("7am", "2026-11-11 07:00"),
        ("17:45", "2026-11-10 17:45"),
        ("7 o'clock", "2026-11-10 19:00"),
        ("noon", "2026-11-11 12:00"),
        ("midnight", "2026-11-11 00:00"),
        ("tomorrow at midnight", "2026-11-12 00:00"),
        ("12am tomorrow", "2026-11-11 00:00"),
        ("12pm tomorrow", "2026-11-11 12:00"),
        ("tonight", "2026-11-10 21:00"),
        ("tonight at 9", "2026-11-10 21:00"),
        ("tonight at 2", "2026-11-11 02:00"),
        ("tonight at 12", "2026-11-11 00:00"),
        ("this evening", "2026-11-10 18:00"),
        ("this afternoon at 3", "2026-11-10 15:00"),
        ("at 7 in the morning", "2026-11-11 07:00"),
        ("today at 5", "2026-11-10 17:00"),
        ("friday 3pm", "2026-11-13 15:00"),
        ("at noon on Friday", "2026-11-13 12:00"),
        ("monday", "2026-11-16 09:00"),
        ("tuesday at 9", "2026-11-17 09:00"),
        ("tuesday at 5pm", "2026-11-10 17:00"),
        ("next tuesday at 5pm", "2026-11-17 17:00"),
        ("dec 5 at 3pm", "2026-12-05 15:00"),
        ("5th of December", "2026-12-05 09:00"),
        ("12/5 14:00", "2026-12-05 14:00"),
        ("jan 2 at 8am", "2027-01-02 08:00"),
        ("2027-01-02 07:00", "2027-01-02 07:00"),
        ("in 3 days at 5pm", "2026-11-13 17:00"),
    ],
)
def test_reads_times_at_midday(text, expected):
    if expected is None:
        with pytest.raises(ParseError):
            parse_when(text, at(NOON))
    else:
        assert read(text) == expected


@pytest.mark.parametrize(
    ("now", "text", "expected"),
    [
        (LATE, "at 7", "2026-11-11 07:00"),
        (LATE, "in 45 minutes", "2026-11-11 00:15"),
        (LATE, "this evening", "2026-11-11 18:00"),
        # Before 05:00 the day has not turned over yet.
        (SMALL_HOURS, "tomorrow at 7", "2026-11-11 07:00"),
        (SMALL_HOURS, "tomorrow", "2026-11-11 09:00"),
        (SMALL_HOURS, "tomorrow at 12:30am", "2026-11-12 00:30"),
        (SMALL_HOURS, "day after tomorrow at 10", "2026-11-12 10:00"),
        (SMALL_HOURS, "tonight at 2", "2026-11-11 02:00"),
        (SMALL_HOURS, "tonight at 9", "2026-11-11 21:00"),
        (SMALL_HOURS, "today at 7", "2026-11-11 07:00"),
    ],
)
def test_reads_times_near_midnight(now, text, expected):
    assert read(text, now) == expected


@pytest.mark.parametrize(
    "text",
    [
        "",
        "   ",
        "soon",
        "call mom",
        "tomorrow at 7 take out the bins",
        "yesterday",
        "at 25",
        "13pm",
        "at 7:75",
        "tomorrow at 7 at 8",
        "monday tuesday",
        "tonight in the morning",
        "feb 30",
        "13/40",
        "2026-02-30 08:00",
        "in 0 minutes",
        "in 30 seconds",
        "in 1.5 days",
        "in 999999999 weeks",
        "in 99999999999999999999 minutes",
        "jan 1 2099",
        "today",
        "9am today",
        "nov 10 at 9am",
        "jan 5 2020",
        "at half past 7",
        "x" * 120,
    ],
)
def test_refuses_what_it_cannot_read(text):
    with pytest.raises(ParseError) as error:
        parse_when(text, at(NOON))
    assert str(error.value)


def test_guesses_are_stated():
    assert "7:00 AM" in " ".join(parse_when("tomorrow at 7", at(NOON)).notes)
    assert "tomorrow" in " ".join(parse_when("7am", at(NOON)).notes)
    assert "before 5:00 AM" in " ".join(parse_when("tomorrow at 7", at(SMALL_HOURS)).notes)
    assert parse_when("tomorrow at 7am", at(NOON)).notes == ()


def test_same_input_gives_same_answer():
    first = parse_when("next friday at 6", at(NOON))
    assert parse_when("next friday at 6", at(NOON)) == first


def elapsed(text: str, now: datetime) -> timedelta:
    return parse_when(text, now).when.astimezone(UTC) - now.astimezone(UTC)


# America/Chicago: forward on 2027-03-14 at 02:00, back on 2027-11-07 at 02:00.


def test_minutes_are_real_minutes_across_a_clock_change():
    before_spring = at("2027-03-14 01:50")
    assert elapsed("in 20 minutes", before_spring) == timedelta(minutes=20)
    assert f"{parse_when('in 20 minutes', before_spring).when:%H:%M}" == "03:10"
    before_autumn = at("2027-11-07 00:30")
    assert elapsed("in 3 hours", before_autumn) == timedelta(hours=3)
    assert f"{parse_when('in 3 hours', before_autumn).when:%H:%M}" == "02:30"


def test_tomorrow_keeps_the_clock_time_across_a_clock_change():
    saturday = at("2027-03-13 12:00")
    found = parse_when("tomorrow at 7", saturday).when
    assert f"{found:%d %H:%M %z}" == "14 07:00 -0500"
    assert elapsed("tomorrow at 7", saturday) == timedelta(hours=18)
    assert f"{parse_when('in 1 day', saturday).when:%d %H:%M}" == "14 12:00"
    autumn = at("2027-11-06 12:00")
    assert elapsed("tomorrow at 12pm", autumn) == timedelta(hours=25)


def test_a_time_that_does_not_exist_moves_forward_and_says_so():
    found = parse_when("tomorrow at 2:30am", at("2027-03-13 12:00"))
    assert f"{found.when:%H:%M %z}" == "03:30 -0500"
    assert "does not exist" in " ".join(found.notes)


def test_a_repeated_time_uses_the_first_one_still_ahead():
    found = parse_when("tomorrow at 1:30am", at("2027-11-06 12:00"))
    assert f"{found.when:%H:%M %z}" == "01:30 -0500"
    assert "twice" in " ".join(found.notes)
    # Between the two, only the second 1:30 is ahead.
    between = at("2027-11-07 01:45").replace(fold=0)
    second = parse_when("today at 1:50am", between)
    assert second.when.astimezone(UTC) > between.astimezone(UTC)
    after_first = datetime(2027, 11, 7, 6, 45, tzinfo=UTC).astimezone(between.tzinfo)
    later = parse_when("today at 1:30am", after_first)
    assert f"{later.when:%H:%M %z}" == "01:30 -0600"
