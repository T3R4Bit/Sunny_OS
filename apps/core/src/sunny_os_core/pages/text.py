"""What a page's text holds: its properties, links and first line, and how to change them.

Everything here works on text alone, so a page edited in Obsidian or by an agent reads the same.
"""

from __future__ import annotations

import difflib
import json
import re
from collections.abc import Callable, Mapping
from typing import Any

import yaml

#: Longer property blocks are treated as plain text.
PROPS_LIMIT = 64_000
SUMMARY_LIMIT = 140
#: Merging compares line by line, which is slow on very long pages.
MERGE_LINES = 20_000

_FRONT = re.compile(r"\A---[ \t]*\n(.*?)(?:^---[ \t]*(?:\n|\Z))", re.DOTALL | re.MULTILINE)
_CODE = re.compile(r"```.*?(?:```|\Z)|`[^`\n]*`", re.DOTALL)
#: ``[[target#heading|shown]]``, keeping what follows the target.
LINK = re.compile(r"\[\[([^\]|#\n]+)((?:#[^\]|\n]*)?(?:\|[^\]\n]*)?)\]\]")
#: A comment, which a page shows small and a summary leaves out.
_COMMENT = re.compile(r"%%[^%\n]+%%")
_PLAIN = re.compile(r"[A-Za-z0-9][A-Za-z0-9 _./+()'-]*")

Props = dict[str, Any]
#: What a property may be set to. A map is written as JSON, which is YAML on one line.
Value = str | list[str] | dict[str, Any] | None


class _Strings(yaml.BaseLoader):
    """Every value as text, and no aliases, which could make a small block expand without end."""

    def compose_node(self, parent: Any, index: Any) -> Any:
        if self.check_event(yaml.AliasEvent):
            raise yaml.YAMLError("aliases are not read")
        return super().compose_node(parent, index)


def normalise(text: str) -> str:
    return text.replace("\r\n", "\n").replace("\r", "\n").removeprefix("\ufeff")


def split(text: str) -> tuple[Props, str]:
    """The properties at the top, and the rest. A block that is not valid YAML holds none."""
    found = _FRONT.match(text)
    if not found or len(found[1]) > PROPS_LIMIT:
        return {}, text
    try:
        read = yaml.load(found[1], Loader=_Strings)  # noqa: S506 - text only, no objects
    except (yaml.YAMLError, RecursionError):
        return {}, text[found.end() :]
    props = read if isinstance(read, dict) else {}
    return {str(k): v for k, v in props.items()}, text[found.end() :]


def words(value: object) -> str:
    """A property as one line of text, or nothing when it is a list or a map."""
    return " ".join(value.split()) if isinstance(value, str) else ""


def simple(props: Props) -> dict[str, str | list[str]]:
    """The properties a person sets: text and lists, without Sunny OS's own maps."""
    out: dict[str, str | list[str]] = {}
    for key, value in props.items():
        if isinstance(value, str):
            out[key] = words(value)
        elif isinstance(value, list) and all(isinstance(v, str) for v in value):
            out[key] = items(value)
    return out


def yes(value: object) -> bool:
    return isinstance(value, str) and value.strip().casefold() in ("true", "yes", "on")


def items(value: object) -> list[str]:
    """A property as a list: a YAML list, or text separated by commas."""
    if isinstance(value, str):
        value = value.split(",")
    if not isinstance(value, list):
        return []
    return [found for v in value if (found := words(v))]


def _scalar(value: str) -> str:
    plain = _PLAIN.fullmatch(value) and value == value.strip()
    return value if plain else json.dumps(value, ensure_ascii=False)


def with_props(text: str, changes: Mapping[str, Value]) -> str:
    """The text with some properties set, or removed when None. Other lines stay as they are."""
    found = _FRONT.match(text)
    lines = found[1].splitlines() if found else []
    body = text[found.end() :] if found else text
    for key, value in changes.items():
        start = next(
            (i for i, line in enumerate(lines) if re.match(rf"{re.escape(key)}:", line)), None
        )
        end = None
        if start is not None:
            # A list or block under the key belongs to it.
            end = start + 1
            while end < len(lines) and re.match(r"[ \t]|-([ \t]|$)", lines[end]):
                end += 1
        if value is None:
            new: list[str] = []
        elif isinstance(value, list):
            quoted = ", ".join(json.dumps(v, ensure_ascii=False) for v in value)
            new = [f"{key}: [{quoted}]"]
        elif isinstance(value, dict):
            new = [f"{key}: {json.dumps(value, ensure_ascii=False)}"]
        else:
            new = [f"{key}: {_scalar(value)}"]
        if start is None:
            lines += new
        else:
            lines[start:end] = new
    if not lines:
        return body
    return "---\n" + "\n".join(lines) + "\n---\n" + body


def summary(body: str) -> str:
    """The first line of writing, without its markdown."""
    fenced = False
    for raw in body.splitlines():
        line = _COMMENT.sub("", raw).strip()
        if line.startswith("```"):
            fenced = not fenced
            continue
        if fenced or not line or line.startswith(("#", "|", "<!--")) or not re.search(r"\w", line):
            continue
        # An empty item, such as "1." waiting to be filled in, is no writing.
        line = re.sub(r"^(?:[-*+]|\d+[.)]|>)(?:\s+|$)(?:\[[ xX]\]\s+)?", "", line)
        line = LINK.sub(lambda m: m[2].partition("|")[2] or m[1].rpartition("/")[2], line)
        line = re.sub(r"!?\[([^\]]*)\]\([^)]*\)", r"\1", line)
        line = re.sub(r"[*_`~]{1,3}", "", line).strip()
        if line:
            return line if len(line) <= SUMMARY_LIMIT else line[: SUMMARY_LIMIT - 1].rstrip() + "…"
    return ""


def links(text: str) -> list[str]:
    """Every page a text links to, as written. Code is not read for links."""
    return list(dict.fromkeys(m[1].strip() for m in LINK.finditer(_CODE.sub("", text))))


def relink(text: str, new: Callable[[str], str | None]) -> str:
    """The text with link targets replaced where ``new`` gives another. Code is left alone."""

    def swap(found: re.Match[str]) -> str:
        target = new(found[1].strip())
        return found[0] if target is None else f"[[{target}{found[2]}]]"

    out, at = [], 0
    for code in _CODE.finditer(text):
        out += [LINK.sub(swap, text[at : code.start()]), code[0]]
        at = code.end()
    return "".join([*out, LINK.sub(swap, text[at:])])


def merge(base: str, mine: str, theirs: str) -> str | None:
    """Both sets of changes made to ``base``, or None when they touch the same lines."""
    if mine == theirs:
        return mine
    one, two, three = (t.splitlines(keepends=True) for t in (base, mine, theirs))
    if max(len(one), len(two), len(three)) > MERGE_LINES:
        return None

    def changes(other: list[str]) -> list[tuple[int, int, list[str]]]:
        matcher = difflib.SequenceMatcher(None, one, other, autojunk=False)
        return [(a, b, other[c:d]) for tag, a, b, c, d in matcher.get_opcodes() if tag != "equal"]

    left, right = changes(two), changes(three)
    out: list[str] = []
    at = 0
    while left or right:
        if left and right:
            (a, b, _), (c, d, _) = left[0], right[0]
            if left[0] == right[0]:
                right.pop(0)
            elif a == c or (a < d and c < b):
                return None
        side = left if not right or (left and left[0][:2] <= right[0][:2]) else right
        start, end, put = side.pop(0)
        out += one[at:start] + put
        at = end
    parts = out + one[at:]
    # Where one side dropped the last line break, two lines would run together.
    return "".join(parts) if all(p.endswith("\n") for p in parts[:-1]) else None
