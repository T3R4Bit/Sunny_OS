"""Reads "tomorrow at 7" or "in 20 minutes" into one instant. No model is involved.

The whole text has to be understood: a word left over is an error, never ignored. Whatever had to
be assumed is returned as a note, and the caller shows the result for confirmation.

Rules for a time given without AM or PM:
* with another day: 7 to 11 are morning, 12 is noon, 1 to 6 are afternoon;
* today, or with no day: the next time the clock shows it;
* after "morning", "afternoon", "evening" or "night": that half of the day.

Before 05:00 the lived day is still yesterday, so "tomorrow" means the day about to start.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from ..clock import DAY_BOUNDARY_HOUR, clock12, logging_day

MAX_AHEAD = timedelta(days=366 * 5)
DEFAULT_TIME = 9
PART_DEFAULTS = {"morning": 9, "afternoon": 15, "evening": 18, "night": 21}

WEEKDAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
MONTHS = (
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
)
_WEEKDAY = (
    r"(monday|tuesday|wednesday|thursday|friday|saturday|sunday|"
    r"mon|tues|tue|weds|wed|thurs|thur|thu|fri|sat|sun)"
)
_MONTH = (
    r"(january|february|march|april|may|june|july|august|september|october|november|december|"
    r"jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)"
)
NUMBERS = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "thirteen": 13,
    "fourteen": 14,
    "fifteen": 15,
    "sixteen": 16,
    "seventeen": 17,
    "eighteen": 18,
    "nineteen": 19,
    "twenty": 20,
    "thirty": 30,
    "forty": 40,
    "fifty": 50,
    "sixty": 60,
    "ninety": 90,
}
_TENS = r"(twenty|thirty|forty|fifty)"
_ONES = r"(one|two|three|four|five|six|seven|eight|nine)"
UNITS = {
    "minute": "minutes",
    "minutes": "minutes",
    "min": "minutes",
    "mins": "minutes",
    "m": "minutes",
    "hour": "hours",
    "hours": "hours",
    "hr": "hours",
    "hrs": "hours",
    "h": "hours",
    "day": "days",
    "days": "days",
    "d": "days",
    "week": "weeks",
    "weeks": "weeks",
    "wk": "weeks",
    "wks": "weeks",
    "w": "weeks",
}
_AMOUNT = (
    r"(\d+(?:\.\d+)?) ?(minutes|minute|mins|min|hours|hour|hrs|hr|days|day|weeks|week|wks|wk|"
    r"m|h|d|w)\b"
)
_SPAN = rf"{_AMOUNT}(?:(?: and | )?{_AMOUNT})*"


class ParseError(ValueError):
    """The text does not name one future time. The message is shown to the owner."""


@dataclass(frozen=True)
class Parsed:
    #: Aware, in the zone of ``now``.
    when: datetime
    notes: tuple[str, ...] = ()


def _normalise(text: str) -> str:
    s = text.lower().replace("’", "'").replace("@", " at ")
    s = re.sub(r"\b([ap])\.\s?m\.?", r"\1m", s)
    s = re.sub(r"[,;!?]", " ", s).strip().rstrip(".")
    s = re.sub(r"\bo'? ?clock\b", "oclock", s)
    s = re.sub(r"(?<=[a-z])-(?=[a-z])", " ", s)
    s = re.sub(rf"\b{_TENS} {_ONES}\b", lambda m: str(NUMBERS[m[1]] + NUMBERS[m[2]]), s)
    s = re.sub(rf"\b({'|'.join(NUMBERS)})\b", lambda m: str(NUMBERS[m[1]]), s)
    s = re.sub(r"\bhalf (an|a) hour\b|\bhalf hour\b", "30 minutes", s)
    s = re.sub(r"\b(a )?quarter (of )?(an )?hour\b", "15 minutes", s)
    s = re.sub(r"\b(an|a|1) hour and a half\b", "1 hour 30 minutes", s)
    s = re.sub(r"\b(\d+) and a half hours\b", r"\1 hours 30 minutes", s)
    s = re.sub(r"\b(\d+) hours and a half\b", r"\1 hours 30 minutes", s)
    s = re.sub(r"\b(an|a) (?=(minute|hour|day|week)\b)", "1 ", s)
    return " ".join(s.split())


def resolve(naive: datetime, tz: ZoneInfo, after: datetime) -> tuple[datetime, str | None]:
    """The instant a wall-clock time names, across daylight saving changes."""
    first = naive.replace(tzinfo=tz, fold=0)
    second = naive.replace(tzinfo=tz, fold=1)
    if first.utcoffset() == second.utcoffset():
        return first, None
    back = first.astimezone(UTC).astimezone(tz)
    if back.replace(tzinfo=None) != naive:
        # Skipped when the clocks go forward: the same distance after the change.
        return back, (
            f"{clock12(naive)} does not exist that day (clocks go forward), "
            f"so {clock12(back)} is used."
        )
    # Repeated when the clocks go back: the first one still ahead.
    chosen = first if first.astimezone(UTC) > after.astimezone(UTC) else second
    which = "first" if chosen.fold == 0 else "second"
    return chosen, f"{clock12(naive)} happens twice that day; the {which} one is used."


def _relative(text: str, now: datetime) -> Parsed | None:
    match = re.fullmatch(rf"(?:in ({_SPAN})|({_SPAN}) (?:from now|later))", text)
    if not match:
        return None
    span = match[1] or next(g for g in match.groups()[1:] if g and re.fullmatch(_SPAN, g))
    totals = {"weeks": 0.0, "days": 0.0, "hours": 0.0, "minutes": 0.0}
    for amount, unit in re.findall(_AMOUNT, span):
        totals[UNITS[unit]] += float(amount)
    days = totals["weeks"] * 7 + totals["days"]
    if days != int(days):
        raise ParseError("Use whole days, or hours for part of a day.")
    elapsed = timedelta(hours=totals["hours"], minutes=totals["minutes"])
    if not days and elapsed < timedelta(minutes=1):
        raise ParseError("Use one minute or more.")
    notes = []
    if days > MAX_AHEAD.days or elapsed > MAX_AHEAD:
        raise ParseError("That is more than five years ahead.")
    start = now
    if days:
        # Whole days keep the time on the clock, whatever daylight saving does in between.
        naive = datetime.combine(
            now.date() + timedelta(days=int(days)), now.time().replace(microsecond=0)
        )
        start, note = resolve(naive, now.tzinfo, now)  # type: ignore[arg-type]
        if note:
            notes.append(note)
    # Hours and minutes are time that passes, so they are added in UTC.
    when = (start.astimezone(UTC) + elapsed).astimezone(now.tzinfo)
    return Parsed(when, tuple(notes))


class _Scanner:
    """Takes recognised pieces out of the text, one kind at a time."""

    def __init__(self, text: str) -> None:
        self.text = f" {text} "

    def take(self, pattern: str) -> list[re.Match[str]]:
        found: list[re.Match[str]] = []

        def remove(match: re.Match[str]) -> str:
            found.append(match)
            return " | "

        self.text = re.sub(rf"(?<=\s)(?:{pattern})(?=\s)", remove, self.text)
        return found

    def leftover(self) -> str:
        words = [w for w in self.text.split() if w not in ("|", "at", "on", "the", "of", "this")]
        return " ".join(words)


@dataclass
class _Day:
    value: date
    #: "today", "tonight", "weekday", "date", "other", or "early" ("tomorrow" before 05:00).
    kind: str


def _calendar_date(today: date, month: int, day: int, year: int | None) -> date:
    try:
        if year is not None:
            return date(year + 2000 if year < 100 else year, month, day)
        for candidate in range(today.year, today.year + 5):
            try:
                found = date(candidate, month, day)
            except ValueError:
                if (month, day) != (2, 29):
                    raise
                continue
            if found >= today:
                return found
    except ValueError:
        pass
    raise ParseError("That date does not exist.")


def _month(name: str) -> int:
    return next(i for i, full in enumerate(MONTHS, 1) if full.startswith(name[:3]))


def _days(scan: _Scanner, now: datetime, notes: list[str]) -> list[_Day]:
    today = now.date()
    lived = logging_day(now)
    early = now.hour < DAY_BOUNDARY_HOUR
    found: list[_Day] = []

    for m in scan.take(r"(\d{4})-(\d{1,2})-(\d{1,2})"):
        found.append(_Day(_calendar_date(today, int(m[2]), int(m[3]), int(m[1])), "date"))
    for m in scan.take(rf"{_MONTH} (\d{{1,2}})(?:st|nd|rd|th)?(?: (\d{{4}}))?"):
        year = int(m[3]) if m[3] else None
        found.append(_Day(_calendar_date(today, _month(m[1]), int(m[2]), year), "date"))
    for m in scan.take(rf"(\d{{1,2}})(?:st|nd|rd|th)?(?: of)? {_MONTH}(?: (\d{{4}}))?"):
        year = int(m[3]) if m[3] else None
        found.append(_Day(_calendar_date(today, _month(m[2]), int(m[1]), year), "date"))
    for m in scan.take(r"(\d{1,2})/(\d{1,2})(?:/(\d{4}|\d{2}))?"):
        year = int(m[3]) if m[3] else None
        found.append(_Day(_calendar_date(today, int(m[1]), int(m[2]), year), "date"))
        notes.append("Read the date as month/day.")

    def after_lived(count: int, word: str) -> _Day:
        value = lived + timedelta(days=count)
        if early:
            when = "later today" if value == today else f"{value:%A}"
            notes.append(f"It is before 5:00 AM, so '{word}' means {when}.")
        return _Day(value, "early" if value == today else "other")

    for _ in scan.take(r"(?:the )?day after tomorrow"):
        found.append(after_lived(2, "the day after tomorrow"))
    for _ in scan.take(r"tomorrow|tommorow|tomorow|tmrw|tmr"):
        found.append(after_lived(1, "tomorrow"))
    for _ in scan.take(r"today"):
        found.append(_Day(today, "today"))
    for _ in scan.take(r"tonight"):
        found.append(_Day(today, "tonight"))
    for m in scan.take(r"in (\d+) (days?|weeks?)"):
        count = int(m[1]) * (7 if m[2].startswith("week") else 1)
        if count > MAX_AHEAD.days:
            raise ParseError("That is more than five years ahead.")
        found.append(_Day(today + timedelta(days=count), "other" if count else "today"))
    for m in scan.take(rf"(?:(next|this) )?{_WEEKDAY}"):
        target = next(i for i, full in enumerate(WEEKDAYS) if full.startswith(m[2][:3]))
        ahead = (target - today.weekday()) % 7
        if m[1] == "next":
            ahead = ahead or 7
            value = today + timedelta(days=ahead)
            notes.append(f"'next {WEEKDAYS[target].title()}' is read as {value:%b} {value.day}.")
        found.append(_Day(today + timedelta(days=ahead), "weekday"))
    return found


@dataclass
class _Time:
    hour: int
    minute: int
    #: "am", "pm", "24" for a 24-hour time, or "" when it could be either.
    half: str
    word: str = ""


def _times(scan: _Scanner, has_day: bool) -> list[_Time]:
    found: list[_Time] = []

    def clock(hour: str, minute: str | None, half: str | None) -> _Time:
        h, m = int(hour), int(minute or 0)
        if m > 59 or h > 23 or (half and not 1 <= h <= 12):
            raise ParseError("That is not a time on the clock.")
        if not half and (h > 12 or h == 0 or (len(hour) == 2 and hour[0] == "0")):
            return _Time(h, m, "24")
        return _Time(h, m, half or "")

    for m in scan.take(r"(?:at )?(?:12 )?(noon|midday|midnight)"):
        word = "midnight" if m[1] == "midnight" else "noon"
        found.append(_Time(0 if word == "midnight" else 12, 0, "24", word))
    for m in scan.take(r"(?:at )?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)"):
        found.append(clock(m[1], m[2], m[3]))
    for m in scan.take(r"(?:at )?(\d{1,2})(\d{2}) ?(am|pm)"):
        found.append(clock(m[1], m[2], m[3]))
    for m in scan.take(r"(?:at )?(\d{1,2}):(\d{2})"):
        found.append(clock(m[1], m[2], None))
    for m in scan.take(r"(?:at )?(\d{1,2}) oclock"):
        found.append(clock(m[1], None, None))
    for m in scan.take(r"at (\d{1,2})"):
        found.append(clock(m[1], None, None))
    # "tomorrow 7": a lone number is a time only when a day was named and nothing else is left.
    if not found and has_day and re.fullmatch(r"\d{1,2}", scan.leftover()):
        for m in scan.take(r"(\d{1,2})"):
            found.append(clock(m[1], None, None))
    return found


def _absolute(text: str, now: datetime) -> Parsed:
    scan = _Scanner(text)
    notes: list[str] = []
    days = _days(scan, now, notes)
    parts = [
        m[1] or m[2]
        for m in scan.take(
            r"(?:in the |this )(morning|afternoon|evening)|"
            r"(?:at )?(morning|afternoon|evening|night)"
        )
    ]
    if len(days) > 1:
        raise ParseError("More than one day is named.")
    day = days[0] if days else None
    times = _times(scan, bool(day or parts))
    if leftover := scan.leftover():
        raise ParseError(f"Not understood: {leftover}")
    if len(times) > 1:
        raise ParseError("More than one time is named.")
    if len(parts) > 1:
        raise ParseError("More than one part of the day is named.")
    if day and day.kind == "tonight":
        if parts and parts[0] != "night":
            raise ParseError("'tonight' and another part of the day do not go together.")
        parts = ["night"]
    part = parts[0] if parts else None
    given = times[0] if times else None
    if not day and not given and not part:
        raise ParseError("No time found. Try 'in 20 minutes' or 'tomorrow at 7'.")

    today = now.date()
    tz: ZoneInfo = now.tzinfo  # type: ignore[assignment]

    def ahead(candidate: datetime) -> bool:
        return candidate.astimezone(UTC) > now.astimezone(UTC)

    def build(on: date, hour: int, minute: int) -> tuple[datetime, str | None]:
        return resolve(datetime.combine(on, time(hour, minute)), tz, now)

    if not given:
        if day and day.kind == "today" and not part:
            raise ParseError("Add a time, for example 'today at 5pm'.")
        hour = PART_DEFAULTS[part] if part else DEFAULT_TIME
        given = _Time(hour, 0, "24")
        notes.append(f"No time given, so {clock12(time(hour))} is used.")

    # Each choice is (days after the named day, hour).
    minute = given.minute
    explicit = given.half != ""
    if given.word == "midnight":
        # The midnight that ends the named day.
        choices = [(1 if day else 0, 0)]
        if day:
            notes.append("Midnight is read as the end of that day.")
    elif given.half == "24":
        choices = [(0, given.hour)]
    elif given.half:
        hour = given.hour % 12 + (12 if given.half == "pm" else 0)
        late = part == "night" and hour < DAY_BOUNDARY_HOUR
        choices = [(1 if late else 0, hour)]
    else:
        h = given.hour
        if part == "morning":
            choices = [(0, h % 12)]
        elif part in ("afternoon", "evening"):
            choices = [(0, h % 12 + 12)]
        elif part == "night":
            if h == 12:
                choices = [(1, 0)]
            elif h >= 6:
                choices = [(0, h + 12)]
            else:
                choices = [(1, h)]
        elif day and day.kind != "today":
            choices = [(0, h if 7 <= h <= 12 else h + 12)]
        else:
            choices = [(0, h % 12), (0, h % 12 + 12)]

    if day is None:
        options = [(n + extra, h) for extra in (0, 1) for n, h in choices]
        base = today
    else:
        options = choices
        base = day.value
        # After midnight, "tonight at 2" is the 2:00 that is coming, not tomorrow night's.
        if day.kind == "tonight" and now.hour < DAY_BOUNDARY_HOUR and choices[0][0] == 1:
            base = logging_day(now)
        passed = day.value == today and not any(
            ahead(build(base + timedelta(days=n), h, minute)[0]) for n, h in options
        )
        # A weekday means the coming one, and an early "tomorrow" that has gone by means the
        # next day. "today" and a written date mean that day only.
        if passed and day.kind == "weekday":
            base = today + timedelta(days=7)
        elif passed and day.kind == "early":
            base = today + timedelta(days=1)

    resolved = [(build(base + timedelta(days=n), h, minute), h) for n, h in options]
    future = [item for item in resolved if ahead(item[0][0])]
    if not future:
        raise ParseError("That time has passed.")
    (when, dst_note), hour = min(future, key=lambda item: item[0][0].astimezone(UTC))
    if not explicit and given.word == "":
        label = clock12(time(hour, minute))
        notes.append(f"Read {given.hour} as {label}; add am or pm to change it.")
    if day is None and when.date() != today and given.word != "midnight" and explicit:
        notes.append("That time has passed today, so it is tomorrow.")
    if dst_note:
        notes.append(dst_note)
    if when - now > MAX_AHEAD:
        raise ParseError("That is more than five years ahead.")
    return Parsed(when, tuple(notes))


def parse_when(text: str, now: datetime) -> Parsed:
    """``now`` is aware and in the owner's zone."""
    cleaned = _normalise(text)
    if not cleaned:
        raise ParseError("Type a time, for example 'in 20 minutes' or 'tomorrow at 7'.")
    if len(cleaned) > 120:
        raise ParseError("That is too long for a time.")
    try:
        return _relative(cleaned, now) or _absolute(cleaned, now)
    except OverflowError:
        raise ParseError("That is more than five years ahead.") from None
