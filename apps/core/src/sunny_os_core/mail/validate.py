"""What may come out of the reader. Anything else is rejected whole."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass

from .prepare import clean

CATEGORIES = ("person", "transaction", "notice", "marketing", "security", "other")
SUMMARY_LIMIT = 280
#: Links, addresses, bare host names and markdown have no place in a summary.
FORBIDDEN = re.compile(
    r"://|www\.|@|[\[\]<>`*#|]|\b[a-z0-9-]+\.(com|net|org|io|ru|cn|co|info|xyz|app|dev|me|link)\b",
    re.I,
)


@dataclass(frozen=True)
class Reading:
    summary: str
    category: str
    suspicion: int


def validate(reply: str) -> Reading | None:
    try:
        data = json.loads(reply)
    except (ValueError, RecursionError):
        return None
    if not isinstance(data, dict) or set(data) != {"summary", "category", "suspicion"}:
        return None
    summary, category, suspicion = data["summary"], data["category"], data["suspicion"]
    if not isinstance(summary, str) or not isinstance(category, str):
        return None
    if type(suspicion) is not int or not 0 <= suspicion <= 100:
        return None
    if category not in CATEGORIES:
        return None
    if not summary.strip() or len(summary) > SUMMARY_LIMIT:
        return None
    if "\n" in summary or clean(summary) != summary or FORBIDDEN.search(summary):
        return None
    return Reading(summary.strip(), category, suspicion)
