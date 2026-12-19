"""Sunny's voice: what is said of a reply, in which voice, and the speech kept for next time.

Replies are markdown written to be read. ``spoken`` turns a piece of one into words to be heard.
What cannot be heard, such as code or a table, is named rather than skipped without a word.
"""

from __future__ import annotations

import html
import re
from collections import OrderedDict
from collections.abc import Callable, Coroutine
from datetime import date, datetime, timedelta
from typing import Any

from .adapters import SourceError
from .adapters.voice import TEXT_LIMIT, Speech, TextToSpeech
from .clock import Clock
from .compute import Priority
from .db import Database

Work = Coroutine[Any, Any, Speech]

CODE = "There is code on screen."
TABLE = "There is a table on screen."
PICTURE = "There is a picture on screen."

# A code block can open inside a quote or a list item. Backticks later on the line make it inline.
_FENCE = re.compile(
    r"^((?:\s*(?:>|[-*+]\s|\d{1,4}[.)]\s))*)\s*(`{3,}(?!.*`)|~{3,})",
)
_RULE = re.compile(r"^\s{0,3}([-*_])(\s*\1){2,}\s*$")
_HEADING = re.compile(r"^\s{0,3}#{1,6}\s+(.*?)\s*#*$")
_QUOTE = re.compile(r"^\s{0,3}(?:>\s?)+")
_BOX = re.compile(r"^\s*[-*+]\s+\[([ xX])\]\s+")
_BULLET = re.compile(r"^\s*[-*+]\s+")
_NUMBER = re.compile(r"^\s*(\d{1,4})[.)]\s+")
_CALLOUT = re.compile(r"^\[!\w+\][-+]?\s*")

_PICTURE = re.compile(r"!\[([^\]]*)\]\([^)]*\)")
_EMBED = re.compile(r"!\[\[[^\]]*\]\]")
_WIKI = re.compile(r"\[\[([^\]|]+)(?:\|([^\]]+))?\]\]")
_LINK = re.compile(r"\[([^\]]+)\]\((?:[^()\s]|\([^()]*\))*(?:\s+\"[^\"]*\")?\)")
_NOTE = re.compile(r"\[\^[^\]]+\]:?")
_URL = re.compile(r"<?\bhttps?://(?:www\.)?([^\s/:>)\]]+)[^\s>)\]]*>?")
_TAG = re.compile(r"</?[a-zA-Z][^<>]*>|<!--.*?-->")
_ESCAPED = re.compile(r"\\([\\`*_{}\[\]()#+\-.!~|>])")
_DAY = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_SPAN = re.compile(r"(?<=\d)\s?[–—]\s?(?=\d)")
# Pictographs, their joiners and flags. Arrows and box drawing are handled as symbols.
_EMOJI = re.compile(
    "[\U0001f000-\U0001faff\U00002600-\U000027bf\U00002b00-\U00002bff\U0000fe0f\U0000200d\U000020e3]"
)
_SYMBOLS = (
    (re.compile(r"\s*(?:→|⇒|->|=>)\s*"), " to "),
    (re.compile(r"\s+[·•|]\s+"), ", "),
    (re.compile(r"\s+[–—]\s+"), ", "),
    (re.compile(r"(?<!\w)[~≈]\s?(?=[\d$€£])"), "about "),
    (re.compile(r"≥\s?"), "at least "),
    (re.compile(r"≤\s?"), "at most "),
    (re.compile(r"(?<=\d)\s?×\s?(?=\d)"), " by "),
    (re.compile(r"(?<!\w)#(?=\d)"), "number "),
)

# What the speech server gets wrong when it is left as written, heard from Kokoro 0.10.


def _each(unit: str, per: str = "") -> tuple[str, str]:
    """One and several."""
    return f"{unit}{per}", f"{unit}s{per}"


_HOUR, _MINUTE, _SECOND, _POUND = map(_each, ("hour", "minute", "second", "pound"))
_UNITS = {
    "h": _HOUR,
    "hr": _HOUR,
    "hrs": _HOUR,
    "min": _MINUTE,
    "mins": _MINUTE,
    "s": _SECOND,
    "sec": _SECOND,
    "secs": _SECOND,
    "ms": _each("millisecond"),
    "mm": _each("millimeter"),
    "cm": _each("centimeter"),
    "km": _each("kilometer"),
    "mi": _each("mile"),
    "ft": ("foot", "feet"),
    "mg": _each("milligram"),
    "g": _each("gram"),
    "kg": _each("kilogram"),
    "oz": _each("ounce"),
    "lb": _POUND,
    "lbs": _POUND,
    "ml": _each("milliliter"),
    "mL": _each("milliliter"),
    "kcal": _each("kilocalorie"),
    "bpm": _each("beat", " per minute"),
    "mph": _each("mile", " per hour"),
    "km/h": _each("kilometer", " per hour"),
    "°": _each("degree"),
    "°F": _each("degree", " Fahrenheit"),
    "°C": _each("degree", " Celsius"),
    "W": _each("watt"),
    "kW": _each("kilowatt"),
    "kWh": _each("kilowatt hour"),
    "KB": _each("kilobyte"),
    "kB": _each("kilobyte"),
    "MB": _each("megabyte"),
    "GB": _each("gigabyte"),
    "TB": _each("terabyte"),
    "MB/s": _each("megabyte", " per second"),
    "GB/s": _each("gigabyte", " per second"),
    "Mbps": _each("megabit", " per second"),
    "Gbps": _each("gigabit", " per second"),
}
_NUMBERED = r"(?<![\w.,])(\d+(?:[.,]\d+)*)"
# "90s" is a decade and "30 s" is not.
_UNIT = re.compile(
    rf"{_NUMBERED}(\s?|-)((?<=\s)s|"
    + "|".join(re.escape(u) for u in sorted(_UNITS, key=len, reverse=True) if u != "s")
    + r")(?![\w/])"
)
_HOURS = re.compile(r"(?<![\w.,:])(\d{1,2})\s?h\s?(\d{1,2})\s?m(?:in)?\b")
_MONEY = {"$": "dollars", "€": "euros", "£": "pounds"}
_MANY = {"k": "thousand", "m": "million", "b": "billion", "bn": "billion"}
_AMOUNT = re.compile(r"([$€£])(\d+(?:[.,]\d+)*)\s?(bn|[kmb])\b", re.IGNORECASE)
# Without an area code only a leading zero tells a phone number from a range such as 500-1000.
_PHONE = re.compile(
    r"(?<![\w.+-])(?:(?:\+?1[ .-]?)?(?:\(\d{3}\)\s?|\d{3}[ .-])\d{3}[ .-]\d{4}|\d{3}-0\d{3})"
    r"(?![\w-])"
)
_WORDS = (
    (re.compile(r"\be\.g\.,?", re.IGNORECASE), "for example,"),
    (re.compile(r"\bi\.e\.,?", re.IGNORECASE), "that is,"),
    (re.compile(r"\bapprox\.", re.IGNORECASE), "approximately"),
    (re.compile(r"\bw/o\b"), "without"),
    (re.compile(r"\bw/(?=\s)"), "with"),
    (re.compile(r"\band/or\b"), "and or"),
    (re.compile(r"\b24/7\b"), "24 7"),
    (re.compile(r"\bTODO\b"), "to do"),
    (re.compile(r"(?<![A-Z])NAS\b"), " nass"),
    # speech.md and example.com, but not a.m. or 1.5.
    (re.compile(r"(?<=\w\w)\.(?=[a-z][a-z0-9]{0,5}\b)"), " dot "),
)


def _day(match: re.Match[str]) -> str:
    try:
        day = date(*(int(part) for part in match.groups()))
    except ValueError:
        return match[0]
    end = "th" if 11 <= day.day <= 13 else {1: "st", 2: "nd", 3: "rd"}.get(day.day % 10, "th")
    return f"{day:%B} {day.day}{end}, {day.year}"


def _unit(match: re.Match[str]) -> str:
    number, between, unit = match.groups()
    one, many = _UNITS[unit]
    # "a 20-min walk" is a 20-minute one.
    return f"{number}{between or ' '}{one if number == '1' or between == '-' else many}"


def _hours(match: re.Match[str]) -> str:
    return " ".join(
        f"{int(n)} {names[int(n) != 1]}"
        for n, names in zip(match.groups(), (_HOUR, _MINUTE), strict=True)
    )


def _phone(match: re.Match[str]) -> str:
    return ", ".join(" ".join(part) for part in re.findall(r"\d+", match[0]))


def _inline(text: str) -> str:
    text = _PICTURE.sub(lambda m: m[1] or PICTURE, text)
    text = _EMBED.sub(PICTURE, text)
    text = _WIKI.sub(lambda m: m[2] or m[1].split("#")[0].rstrip("/").split("/")[-1], text)
    text = _NOTE.sub("", text)
    text = _LINK.sub(r"\1", text)
    text = _URL.sub(lambda m: f"a link to {m[1]}", text)
    text = _TAG.sub("", text)
    # Marks may have lost their other half when a reply was cut into sentences.
    text = text.replace("`", "").replace("**", "").replace("__", "").replace("~~", "")
    text = re.sub(r"(?<![\w\\])[*_](?=\S)|(?<=\S)(?<!\\)[*_](?!\w)", "", text)
    text = _ESCAPED.sub(r"\1", text)
    text = html.unescape(text)
    text = _EMOJI.sub("", text)
    text = _DAY.sub(_day, text)
    text = _SPAN.sub(" to ", text)
    text = _PHONE.sub(_phone, text)
    text = _HOURS.sub(_hours, text)
    text = _UNIT.sub(_unit, text)
    text = _AMOUNT.sub(lambda m: f"{m[2]} {_MANY[m[3].lower()]} {_MONEY[m[1]]}", text)
    for found, said in (*_SYMBOLS, *_WORDS):
        text = found.sub(said, text)
    # Square brackets can hold instructions for the speech server, such as a pause.
    text = re.sub(r"[\[\]{}<>\\]", " ", text)
    return re.sub(r"\s+", " ", text).strip(" ,")


def spoken(markdown: str) -> str:
    """A piece of a reply as it is said, or nothing when there is nothing to say."""
    said: list[str] = []

    def add(line: str) -> None:
        # A list item or heading ends like a sentence, so the voice rests there.
        if line and line[-1] not in ".!?:;,…":
            line += "."
        if re.search(r"\w", line):
            said.append(line)

    fence = ""
    quoted = False
    table = False
    paragraph: list[str] = []

    def flush() -> None:
        add(_inline(" ".join(paragraph)))
        paragraph.clear()

    for line in markdown.splitlines():
        bare = _QUOTE.sub("", line)
        if fence and quoted and bare == line:
            # The quote ended, and the code with it.
            fence = ""
        if fence:
            end = (bare if quoted else line).strip()
            if end.startswith(fence) and not end.strip("`~"):
                fence = ""
            continue
        if marks := _FENCE.match(line):
            flush()
            fence = marks[2]
            quoted = ">" in marks[1]
            said.append(CODE)
            continue
        if bare.lstrip().startswith("|"):
            if not table:
                flush()
                said.append(TABLE)
            table = True
            continue
        table = False
        line = _CALLOUT.sub("", bare)
        if not line.strip() or _RULE.match(line):
            flush()
            continue
        if heading := _HEADING.match(line):
            flush()
            add(_inline(heading[1]))
            continue
        if box := _BOX.match(line):
            flush()
            paragraph.append(("Done: " if box[1] != " " else "") + line[box.end() :])
        elif bullet := _BULLET.match(line):
            flush()
            paragraph.append(line[bullet.end() :])
        elif number := _NUMBER.match(line):
            flush()
            paragraph.append(f"{number[1]}: {line[number.end() :]}")
        else:
            paragraph.append(line.strip())
    flush()
    return " ".join(said)


#: One voice, or up to four mixed by weight: ``af_bella(70)+af_heart(30)``.
_ONE = r"[A-Za-z0-9][\w.\-]{0,63}(?:\(\d{1,3}(?:\.\d{1,2})?\))?"
VOICE = re.compile(rf"{_ONE}(?:\+{_ONE}){{0,3}}")
SLOWEST, FASTEST = 0.7, 1.5
#: How long the server's list of voices is trusted.
LIST_FOR = timedelta(minutes=10)
KEEP_BYTES = 16 * 1024 * 1024
_KEY = "voice"


def names_in(voice: str) -> list[str]:
    return [part.split("(")[0] for part in voice.split("+")]


class Speaking:
    """Sunny has one voice, chosen once and used on every device."""

    def __init__(
        self,
        db: Database,
        clock: Clock,
        tts: TextToSpeech,
        voice: str,
        run: Callable[[Priority, Callable[[], Work]], Work],
    ) -> None:
        self.db = db
        self.clock = clock
        self.tts = tts
        self.default = voice
        self.run = run
        self._kept: OrderedDict[tuple[str, float, str], Speech] = OrderedDict()
        self._size = 0
        self._listed: tuple[datetime, list[str]] | None = None

    @property
    def voice(self) -> str:
        return str((self.db.get(_KEY) or {}).get("voice") or self.default)

    @property
    def speed(self) -> float:
        return float((self.db.get(_KEY) or {}).get("speed") or 1.0)

    async def voices(self) -> list[str]:
        """The server's own voices by name. A server without a list gives none."""
        now = self.clock.now()
        if self._listed is None or now - self._listed[0] >= LIST_FOR:
            self._listed = (now, await self.tts.voices())
        return self._listed[1]

    async def check(self, voice: str) -> None:
        """Raises ValueError for a voice the server does not have."""
        if not VOICE.fullmatch(voice) or re.search(r"\(0+(\.0+)?\)", voice):
            raise ValueError("write a voice as a name, or a mix such as af_bella(2)+af_heart(1)")
        try:
            known = await self.voices()
        except SourceError:
            known = []
        missing = [name for name in names_in(voice) if known and name not in known]
        if missing:
            raise ValueError(f"the speech server has no voice called {missing[0]}")

    async def change(self, voice: str, speed: float) -> None:
        await self.check(voice)
        self.db.put(_KEY, {"voice": voice, "speed": speed})

    async def say(
        self,
        markdown: str,
        priority: Priority,
        voice: str | None = None,
        speed: float | None = None,
    ) -> Speech | None:
        """The speech for a piece of a reply, or nothing when there is nothing to say."""
        text = spoken(markdown)
        if not text:
            return None
        if len(text) > TEXT_LIMIT:
            raise ValueError(f"send at most {TEXT_LIMIT} characters at a time")
        key = (voice or self.voice, speed or self.speed, text)
        if kept := self._kept.get(key):
            self._kept.move_to_end(key)
            return kept
        speech = await self.run(priority, lambda: self.tts.synthesize(text, key[0], key[1]))
        self._keep(key, speech)
        return speech

    def _keep(self, key: tuple[str, float, str], speech: Speech) -> None:
        """Kept in memory only, so a reply can be heard again without being made again."""
        if replaced := self._kept.pop(key, None):
            self._size -= len(replaced.audio)
        self._kept[key] = speech
        self._size += len(speech.audio)
        while self._size > KEEP_BYTES:
            _, oldest = self._kept.popitem(last=False)
            self._size -= len(oldest.audio)
