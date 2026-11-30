"""Search over Sunny OS's own documents. Plain word matching (BM25), no model and no index file.

Only the documents listed here are read. They ship with the app and hold no secrets.
"""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path

#: Paths under the docs root, each with the label shown beside a quotation.
DOCUMENTS: tuple[tuple[str, str], ...] = (
    ("docs/GUIDE.md", "Guide"),
    ("README.md", "Readme"),
    ("docs/BLOCKERS.md", "Setup needed"),
    ("docs/DECISIONS.md", "Decisions"),
    ("docs/PLAN.md", "Plan (not built unless it says so)"),
    ("docs/ios-shortcuts.md", "iPhone shortcuts"),
    ("deploy/https.md", "HTTPS"),
)
#: A passage must hold at least this share of the question's words to count as covering it.
COVERAGE = 0.5
PASSAGE_LIMIT = 700
K1 = 1.5
B = 0.75

STOPWORDS = frozenset(
    re.findall(
        r"[a-z]+",
        """a about am an and any are as at be been being but by can could did do does doing for from
    get got had has have how i if in into is it its just me my of on or our please should so some
    sunny tell than that the their them then there these they this those to up us use used using
    new was we were what when where which who why will with would you your os""",
    )
)


@dataclass(frozen=True)
class Passage:
    title: str
    text: str


def terms(text: str) -> list[str]:
    """Lower-case words without the common ones, with simple endings removed."""
    out = []
    for word in re.findall(r"[a-z0-9]+", text.lower()):
        if word in STOPWORDS or (len(word) < 2 and not word.isdigit()):
            continue
        for ending in ("ing", "ed", "es", "s"):
            if word.endswith(ending) and len(word) - len(ending) >= 3:
                word = word[: -len(ending)]
                break
        out.append(word.removesuffix("e") if len(word) > 3 else word)
    return out


def split(markdown: str, label: str) -> list[Passage]:
    """One passage per paragraph or table row, titled with the headings above it."""
    passages: list[Passage] = []
    headings: dict[int, str] = {}
    block: list[str] = []
    table_head: list[str] = []
    fenced = False

    def flush() -> None:
        text = "\n".join(block).strip()
        block.clear()
        if text:
            title = " / ".join([label, *(headings[k] for k in sorted(headings) if k > 1)])
            passages.append(Passage(title, text[:PASSAGE_LIMIT]))

    for line in markdown.splitlines():
        if line.lstrip().startswith("```"):
            fenced = not fenced
            block.append(line)
            continue
        if fenced:
            block.append(line)
            continue
        heading = re.match(r"(#{1,6})\s+(.*)", line)
        if heading:
            flush()
            level = len(heading.group(1))
            headings = {k: v for k, v in headings.items() if k < level}
            headings[level] = heading.group(2).strip()
        elif line.startswith("|"):
            if not table_head:
                flush()
                table_head.append(line)
            elif not re.fullmatch(r"[|\s:-]+", line):
                names = [c.strip() for c in table_head[0].strip("|").split("|")]
                cells = [c.strip() for c in line.strip("|").split("|")]
                block.extend(
                    f"{name}: {cell}" if name else cell
                    for name, cell in zip(names, cells, strict=False)
                    if cell
                )
                flush()
        else:
            table_head.clear()
            if line.strip():
                # Each list item stands alone, so one match does not drag in the whole list.
                if re.match(r"\s*([-*]|\d+\.)\s", line):
                    flush()
                block.append(line)
            else:
                flush()
    flush()
    return passages


class DocSearch:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.passages: list[Passage] = []
        for path, label in DOCUMENTS:
            try:
                text = (root / path).read_text(encoding="utf-8")
            except OSError:
                continue
            self.passages.extend(split(text, label))
        # Headings say what a passage is about, so their words count twice.
        self._counts = [Counter(terms(f"{p.title} {p.title} {p.text}")) for p in self.passages]
        self._length = sum(sum(c.values()) for c in self._counts) / max(1, len(self._counts))
        self._seen = Counter(word for counts in self._counts for word in counts)

    def search(self, question: str, limit: int = 4) -> list[Passage]:
        """Best first. Empty when nothing holds enough of the question."""
        wanted = set(terms(question))
        if not wanted:
            return []
        total = len(self.passages)
        scored: list[tuple[float, int]] = []
        for index, counts in enumerate(self._counts):
            found = wanted & counts.keys()
            if len(found) / len(wanted) < COVERAGE:
                continue
            size = sum(counts.values())
            score = sum(
                math.log(1 + (total - self._seen[w] + 0.5) / (self._seen[w] + 0.5))
                * (counts[w] * (K1 + 1))
                / (counts[w] + K1 * (1 - B + B * size / self._length))
                for w in found
            )
            # The guide is written to answer questions, so it wins a close call.
            if self.passages[index].title.startswith("Guide"):
                score *= 1.25
            scored.append((score, index))
        return [self.passages[i] for _, i in sorted(scored, key=lambda s: (-s[0], s[1]))[:limit]]
