"""Finds the time in a line such as "Lunch with Ana friday 1pm to 2pm". What is left is the name.

The time itself is read by ``parse_when``, which accepts only what it understands whole. Here the
longest run of words at the end or the start that it accepts is taken. A lone number is never a
time, so "Read chapter 9" stays a name.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timedelta

from .parse import ParseError, parse_when

MAX_WORDS = 40
#: Words that only join a name to its time.
_JOINERS = {"at", "on", "by", "due", "this", "for", "from", "the", "-", "–", "@", ","}
_DAY = (
    r"today|tonight|tomorrow|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|"
    r"jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|"
    r"sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|\d{4}-\d{2}-\d{2}|\d{1,2}/\d{1,2}"
)
_CLOCK = (
    r"\d{1,2}:\d{2}|\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?|at\s+\d{1,2}|noon|midnight|morning|afternoon|"
    r"evening|night|tonight|in\s+(?:an?|\d+)\s*(?:m|h|min|hour)\w*"
)
_HAS_DAY = re.compile(rf"\b(?:{_DAY})\b|\bin\s+(?:a|\d+)\s+(?:day|week)s?\b", re.IGNORECASE)
_HAS_CLOCK = re.compile(rf"(?:^|\s)(?:{_CLOCK})(?:\s|$)", re.IGNORECASE)
#: "1pm to 2pm", "1-2:30 pm", "11 to 1pm"
_SPAN = re.compile(
    r"(\d{1,2})(:\d{2})?\s*([ap]m)?\s*(?:-|–|to|until)\s*(\d{1,2})(:\d{2})?\s*([ap]m)\b",
    re.IGNORECASE,
)


@dataclass(frozen=True)
class Spotted:
    title: str
    start: datetime
    end: datetime | None
    #: Whether a clock time was given, rather than only a day.
    timed: bool


def _one_start(found: re.Match[str]) -> tuple[str, int]:
    """A span's start as a clock time of its own, and its length in minutes."""
    first, last = int(found[1]) % 12, int(found[4]) % 12
    later = found[6].lower()
    half = (found[3] or "").lower()
    if not half:
        # "11 to 1pm" begins in the morning, "1 to 3pm" in the afternoon.
        half = later if first <= last else ("am" if later == "pm" else "pm")
    begin = first * 60 + int((found[2] or ":0")[1:]) + (720 if half == "pm" else 0)
    end = last * 60 + int((found[5] or ":0")[1:]) + (720 if later == "pm" else 0)
    return f"{found[1]}{found[2] or ''}{half}", (end - begin) % 1440


def spot(text: str, now: datetime) -> Spotted | None:
    text = " ".join(text.split())
    minutes = 0
    if found := _SPAN.search(text):
        clock, minutes = _one_start(found)
        text = text[: found.start()] + clock + text[found.end() :]
    words = text.split(" ")
    if len(words) > MAX_WORDS:
        return None
    count = len(words)
    # The longest phrase wins; at the end of the line before the start of it.
    for size in range(count - 1, 0, -1):
        for begin in (count - size, 0):
            phrase = " ".join(words[begin : begin + size])
            has_clock = bool(_HAS_CLOCK.search(phrase))
            if not has_clock and not _HAS_DAY.search(phrase):
                continue
            try:
                when = parse_when(phrase.strip(" ,-–@"), now).when
            except ParseError:
                continue
            rest = words[:begin] if begin else words[size:]
            while rest and rest[-1].lower().strip(",") in _JOINERS | {""}:
                rest.pop()
            while not begin and rest and rest[0].lower().strip(",:") in _JOINERS | {""}:
                rest.pop(0)
            title = " ".join(rest).strip(" ,-–:")
            if not title:
                continue
            end = when + timedelta(minutes=minutes) if minutes and has_clock else None
            return Spotted(title, when, end, has_clock)
    return None
