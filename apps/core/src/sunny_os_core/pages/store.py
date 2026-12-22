"""Pages as markdown files. The files are the source of truth; the database holds an index that can
be rebuilt from them, and earlier versions of each page.

Files also change from outside, in Obsidian or over a file share, so ``scan`` looks for that. Every
save states which version it started from: changes made meanwhile are merged, and when the same
lines changed on both sides the second text is kept as its own page. Nothing is ever lost.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import logging
import os
import re
import secrets
import shutil
import threading
import zipfile
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from datetime import datetime, timedelta
from pathlib import Path
from typing import IO, Any

from ..clock import Clock, iso, logging_day, parse_iso, utc_iso
from ..db import Database
from ..schemas import (
    PageDetail,
    PageHit,
    PageRow,
    PageSaved,
    PagesChanged,
    PageVersion,
    TrashedPage,
)
from . import text as t
from .paths import (
    CONTENTS,
    MEMORY,
    PROJECTS,
    TRASH,
    PathRefused,
    check,
    clean_name,
    file_of,
    generated,
    join,
    name_of,
    parent_of,
)

log = logging.getLogger(__name__)

#: The largest page, in characters.
TEXT_LIMIT = 500_000
#: Larger files are left out of the index.
FILE_LIMIT = 2_000_000
#: How many sidebar sections there may be.
CATEGORY_LIMIT = 40
PAGE_LIMIT = 20_000
BATCH = 100
#: Saves by one author this close together count as one version.
SITTING = timedelta(minutes=10)
#: How long the in-between saves are kept, for merging a device that was offline.
KEEP_MINOR = timedelta(days=14)
KEEP_VERSIONS = 100
OWNER = "You"
OUTSIDE = "outside Sunny OS"
#: How many pages one message to open clients names.
NEWS_LIMIT = 200
#: Some emoji are several characters long.
ICON_LIMIT = 16
FILES = "files"
INBOX = "Inbox"
#: In each trash folder: the path its page had.
ORIGIN = ".origin"

CONTENTS_NOTE = (
    "<!-- Kept by Sunny OS: what is in this folder, one line each. Rewritten when a page here "
    "changes. -->"
)
MEMORY_TEXT = """# Memory

What Sunny and other assistants should know before working on this project. They read this first and
keep it current: decisions, open questions, where things are.
"""

_LIST_ITEM = re.compile(r"\s*(?:[-*+]|\d+[.)])\s")
_HEADING = re.compile(r"(#{1,6})\s+(.*?)\s*#*$")


class PageMissing(Exception):
    pass


class PageRefused(Exception):
    """Says why a change was not made."""


def digest(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:32]


def section_end(lines: list[str], heading: str) -> int | None:
    """The line after the last text under a heading, or None without that heading."""
    wanted = heading.strip().lstrip("#").strip().casefold()
    level = 0
    fenced = False
    end = len(lines)
    for i, line in enumerate(lines):
        if line.lstrip().startswith("```"):
            fenced = not fenced
        found = None if fenced else _HEADING.match(line)
        if not found:
            continue
        if level and len(found[1]) <= level:
            end = i
            break
        if not level and found[2].strip().casefold() == wanted:
            level = len(found[1])
    if not level:
        return None
    while not lines[end - 1].strip():
        end -= 1
    return end


class PageStore:
    """Methods block on the disk, so callers on the event loop run them in a thread."""

    def __init__(self, db: Database, clock: Clock, root: Path) -> None:
        self.db = db
        self.clock = clock
        self.root = root
        self._lock = threading.RLock()
        #: Counts changes to the index, so what is built from it knows when to build again.
        self.revision = 0
        #: Pictures and other files in the vault, by name, as links to them are written.
        self._attached: dict[str, list[str]] = {}
        #: Folders' own orders as read, with the time of the file they came from.
        self._orders: dict[str, tuple[int, list[str]]] = {}
        #: The sidebar's sections as read from the top folder's contents file, with its time.
        self._sections: tuple[int, dict[str, list[str]]] | None = None
        #: The sections as open clients were last told, to tell them of a change.
        self._told_sections: dict[str, list[str]] = {}
        self._changed: set[str] = set()
        self._moved: dict[str, str] = {}
        #: Pages an assistant wrote in, with its name.
        self._wrote: dict[str, str] = {}
        #: Where pages went, so a save from a device that has not heard yet still arrives.
        self._forwards: dict[str, str] = {}

    # ── files ─────────────────────────────────────────────────────────────────

    def _read(self, path: str) -> str:
        try:
            return t.normalise(file_of(self.root, path).read_text("utf-8"))
        except FileNotFoundError as error:
            raise PageMissing(path) from error
        except (OSError, UnicodeDecodeError) as error:
            raise PageRefused("That page cannot be read.") from error

    def _write(self, path: str, text: str, *, wait: bool = True) -> None:
        """Replaces the file in one step, so a crash leaves the old text or the new, not half."""
        target = file_of(self.root, path)
        draft = target.with_name(f".{secrets.token_hex(6)}.tmp")
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            with draft.open("w", encoding="utf-8", newline="\n") as out:
                out.write(text)
                if wait:
                    out.flush()
                    os.fsync(out.fileno())
            draft.replace(target)
        except OSError as error:
            with contextlib.suppress(OSError):
                draft.unlink(missing_ok=True)
            raise PageRefused("The vault folder cannot be written.") from error

    # ── index ─────────────────────────────────────────────────────────────────

    def _index(self, path: str, text: str, updated_at: str | None = None) -> None:
        stat = file_of(self.root, path).stat()
        props, body = t.split(text)
        with self.db.transaction():
            self._forget(path)
            number = self.db.run(
                "INSERT INTO pages (path, parent, summary, props, version, mtime, size, updated_at)"
                " VALUES (?,?,?,?,?,?,?,?)",
                (
                    path,
                    parent_of(path),
                    t.summary(body),
                    json.dumps(props),
                    digest(text),
                    stat.st_mtime_ns,
                    stat.st_size,
                    updated_at or utc_iso(self.clock.now()),
                ),
            )
            self.db.run(
                "INSERT INTO page_search (rowid, path, title, body) VALUES (?,?,?,?)",
                (number, path, name_of(path), body),
            )
            for target in t.links(body):
                self.db.run(
                    "INSERT INTO page_links (source, target, name) VALUES (?,?,?)",
                    (path, target, name_of(target.removesuffix(".md")).casefold()),
                )
        self._changed.add(path)
        self.revision += 1

    def _forget(self, path: str) -> None:
        # By number: finding a path in the search table would read all of it.
        if row := self.db.one("SELECT rowid AS number FROM pages WHERE path = ?", (path,)):
            self.db.run("DELETE FROM page_search WHERE rowid = ?", (row["number"],))
        self.db.run("DELETE FROM pages WHERE path = ?", (path,))
        self.db.run("DELETE FROM page_links WHERE source = ?", (path,))

    def _paths(self) -> list[str]:
        return [r["path"] for r in self.db.all("SELECT path FROM pages ORDER BY path")]

    def scan(self) -> set[str]:
        """Brings the index up to date with the files. Returns the pages that changed."""
        with self._lock:
            known = {
                r["path"]: r for r in self.db.all("SELECT path, mtime, size, version FROM pages")
            }
            seen: set[str] = set()
            changed: set[str] = set()
            look: list[tuple[str, os.stat_result]] = []
            for path, stat in self._files():
                seen.add(path)
                was = known.get(path)
                if not was or (was["mtime"], was["size"]) != (stat.st_mtime_ns, stat.st_size):
                    look.append((path, stat))
            # In batches: one commit per page is slow, and one for all would hold up everyone else.
            for at in range(0, len(look), BATCH):
                with self.db.transaction():
                    self._take_in(look[at : at + BATCH], known, changed)
            for path in known.keys() - seen:
                self._forget(path)
                self._changed.add(path)
                self.revision += 1
                changed.add(path)
            if changed:
                self._contents({parent_of(p) for p in changed})
            return changed

    def _take_in(
        self, look: list[tuple[str, os.stat_result]], known: dict[str, Any], changed: set[str]
    ) -> None:
        """Reads files that look different from what the index has."""
        for path, stat in look:
            was = known.get(path)
            try:
                text = self._read(path)
            except (PageMissing, PageRefused, PathRefused):
                continue
            if was and was["version"] == digest(text):
                self.db.run(
                    "UPDATE pages SET mtime = ?, size = ? WHERE path = ?",
                    (stat.st_mtime_ns, stat.st_size, path),
                )
                continue
            # The time it was written, not the time it was noticed.
            written = utc_iso(datetime.fromtimestamp(stat.st_mtime, self.clock.tz))
            self._index(path, text, written)
            if was and not generated(path):
                self._remember(path, text, OUTSIDE)
            changed.add(path)

    def _files(self) -> Iterable[tuple[str, os.stat_result]]:
        count = 0
        attached: dict[str, list[str]] = defaultdict(list)
        self._attached = attached
        for folder, names, files in os.walk(self.root):
            here = Path(folder)
            names[:] = sorted(
                n for n in names if not n.startswith(".") and not (here / n).is_symlink()
            )
            for name in sorted(files):
                stem, _, kind = name.rpartition(".")
                if kind != "md" and stem and not name.startswith("."):
                    attached[name.casefold()].append(
                        (here / name).relative_to(self.root).as_posix()
                    )
                if kind != "md" or not stem or name.startswith("."):
                    continue
                if stem == CONTENTS:
                    self._notice_order(here / name)
                    continue
                file = here / name
                try:
                    if file.is_symlink():
                        continue
                    stat = file.stat()
                except OSError:
                    continue
                if stat.st_size > FILE_LIMIT:
                    continue
                yield file.with_name(stem).relative_to(self.root).as_posix(), stat
                count += 1
                if count >= PAGE_LIMIT:
                    log.warning("only the first %d pages were read", PAGE_LIMIT)
                    return

    def take_news(self) -> PagesChanged:
        """What happened since this was last asked, for open clients."""
        with self._lock:
            changed, self._changed = self._changed, set()
            moved, self._moved = self._moved, {}
            wrote, self._wrote = self._wrote, {}
            here = {p for p in changed if self.exists(p)}
            sections = self._sections_read()
            told, self._told_sections = self._told_sections, sections
            return PagesChanged(
                paths=sorted(here)[:NEWS_LIMIT],
                moved=dict(sorted(moved.items())[:NEWS_LIMIT]),
                gone=sorted(changed - here - moved.keys())[:NEWS_LIMIT],
                by={p: who for p, who in sorted(wrote.items()) if p in here},
                categories=told != sections,
            )

    def find(self, path: str) -> str:
        """The page a client or an agent means, whatever its capitals."""
        if self.db.one("SELECT 1 AS x FROM pages WHERE path = ?", (path,)):
            return path
        wanted = check(path).casefold()
        for found in self._paths():
            if found.casefold() == wanted:
                return found
        if moved := self._forwards.get(path):
            return self.find(moved)
        raise PageMissing(path)

    def exists(self, path: str) -> bool:
        wanted = path.casefold()
        return any(p.casefold() == wanted for p in self._paths())

    # ── reading ───────────────────────────────────────────────────────────────

    def rows(self) -> list[PageRow]:
        """Every page, and every folder without one: parents first, in the order to show."""
        with self._lock:
            found = {r["path"]: self._row(r) for r in self.db.all("SELECT * FROM pages")}
            for path in list(found):
                while path := parent_of(path):
                    if path not in found:
                        found[path] = PageRow(
                            path=path,
                            title=name_of(path),
                            parent=parent_of(path),
                            folder_only=True,
                            read_only=generated(path),
                        )
            sections = self._top_sections()
            inside: dict[str, list[PageRow]] = defaultdict(list)
            for row in found.values():
                if not row.parent:
                    row.category = sections.get(row.path.casefold(), "")
                inside[row.parent].append(row)
            out: list[PageRow] = []

            def walk(parent: str) -> None:
                order = {name.casefold(): i for i, name in enumerate(self._order(parent))}

                def place(row: PageRow) -> tuple[bool, int, str]:
                    name = name_of(row.path)
                    at = order.get(name.casefold(), len(order))
                    return (name == MEMORY, at, row.title.casefold())

                for row in sorted(inside.get(parent, []), key=place):
                    out.append(row)
                    walk(row.path)

            walk("")
            return out

    def _row(self, record: dict) -> PageRow:
        path = record["path"]
        props = json.loads(record["props"])
        name = name_of(path)
        return PageRow(
            path=path,
            title="Memory" if name == MEMORY else name,
            parent=parent_of(path),
            summary=record["summary"],
            updated_at=record["updated_at"],
            read_only=generated(path),
            project=parent_of(path).casefold() == PROJECTS,
            status=t.words(props.get("status") or props.get("Status")),
            event="start" in props,
            icon=t.words(props.get("icon"))[:ICON_LIMIT],
            favorite=t.yes(props.get("favorite")),
            database=isinstance(props.get("database"), dict),
        )

    def _created(self, path: str, updated_at: str) -> str:
        """When a page was first kept here. One that came from outside is as old as it looks."""
        first = self.db.one("SELECT min(saved_at) AS at FROM page_history WHERE path = ?", (path,))
        return min(filter(None, [first["at"] if first else None, updated_at]))

    def page(self, path: str) -> PageDetail:
        with self._lock:
            path = self.find(path)
            text = self._read(path)
            version = digest(text)
            record = self.db.one("SELECT * FROM pages WHERE path = ?", (path,))
            if not record or record["version"] != version:
                # Changed outside since the last look.
                self.scan()
                record = self.db.one("SELECT * FROM pages WHERE path = ?", (path,))
                if not record:
                    raise PageMissing(path)
            props = json.loads(record["props"])
            last = self.db.one(
                "SELECT author FROM page_history WHERE path = ? ORDER BY id DESC LIMIT 1", (path,)
            )
            return PageDetail(
                **self._row(record).model_dump(),
                text=text,
                version=version,
                author=last["author"] if last else "",
                created_at=self._created(path, record["updated_at"]),
                locked=t.yes(props.get("locked")),
                props=t.simple(props),
                backlinks=self.backlinks(path),
            )

    def search(self, query: str, limit: int = 20) -> list[PageHit]:
        """Pages holding every word, best first. The last word may be unfinished."""
        found = re.findall(r"\w+", query)[:12]
        if not found:
            return []
        match = " ".join(f'"{w}"' for w in found) + "*"
        return [
            PageHit(
                path=r["path"],
                title="Memory" if name_of(r["path"]) == MEMORY else r["title"],
                excerpt=" ".join(r["excerpt"].split()),
            )
            for r in self.db.all(
                "SELECT path, title, snippet(page_search, 2, '', '', '…', 24) AS excerpt "
                "FROM page_search WHERE page_search MATCH ? "
                "ORDER BY bm25(page_search, 0, 8.0, 1.0) LIMIT ?",
                (match, limit),
            )
        ]

    # ── links ─────────────────────────────────────────────────────────────────

    def _names(self) -> dict[str, list[str]]:
        names: dict[str, list[str]] = defaultdict(list)
        for path in self._paths():
            names[name_of(path).casefold()].append(path)
        return names

    @staticmethod
    def _resolve(target: str, source: str, names: dict[str, list[str]]) -> str | None:
        """The page a link means: by path, else by name, nearest to the linking page first."""
        wanted = target.strip().strip("/").removesuffix(".md").casefold()
        options = names.get(name_of(wanted), [])
        if "/" in wanted:
            options = [p for p in options if f"/{p.casefold()}".endswith(f"/{wanted}")]
        folder = parent_of(source)
        return min(
            options,
            key=lambda p: (p.casefold() != wanted, parent_of(p) != folder, p.count("/"), p),
            default=None,
        )

    def resolve(self, target: str, source: str = "") -> str | None:
        return self._resolve(target, source, self._names())

    def resolve_many(self, targets: list[str], source: str) -> dict[str, str]:
        """The pages several links mean, reading the list of names once."""
        names = self._names()
        found = {target: self._resolve(target, source, names) for target in targets}
        return {target: path for target, path in found.items() if path}

    def backlinks(self, path: str) -> list[str]:
        """Pages that link here."""
        names = self._names()
        found = self.db.all(
            "SELECT DISTINCT source, target FROM page_links WHERE name = ? ORDER BY source",
            (name_of(path).casefold(),),
        )
        return list(
            dict.fromkeys(
                r["source"]
                for r in found
                if r["source"] != path and self._resolve(r["target"], r["source"], names) == path
            )
        )

    # ── writing ───────────────────────────────────────────────────────────────

    def _unlocked(self, path: str, author: str) -> None:
        """A locked page stays where it is, and so does whatever holds it, unless the owner asks."""
        if author == OWNER:
            return
        for page in self._under(path):
            row = self.db.one("SELECT props FROM pages WHERE path = ?", (page,))
            if row and t.yes(json.loads(row["props"]).get("locked")):
                raise PageRefused(f"The owner locked {page}. Ask them to unlock it.")

    def _editable(self, path: str) -> None:
        if generated(path):
            raise PageRefused("Sunny OS writes this page itself, so changes would be lost.")

    @staticmethod
    def _fits(text: str) -> str:
        text = t.normalise(text)
        if len(text) > TEXT_LIMIT:
            raise PageRefused(f"A page can be at most {TEXT_LIMIT:,} characters.")
        return text

    def _store(self, path: str, text: str, author: str) -> None:
        self._write(path, text)
        self._index(path, text)
        self._remember(path, text, author)
        if author not in (OWNER, OUTSIDE):
            self._wrote[path] = author

    def free_name(self, parent: str, title: str) -> str:
        """The title, or the first of "title 2", "title 3" that no page there has."""
        with self._lock:
            name, folder = clean_name(title), self.folder(parent)
            number = 1
            while self._occupied(join(folder, name if number == 1 else f"{name} {number}")):
                number += 1
            return name if number == 1 else f"{name} {number}"

    def from_template(self, path: str, author: str) -> str:
        """A template's text for a new page. What marks the template itself stays behind."""
        return t.with_props(self.page(path).text, {"favorite": None, "locked": None})

    def duplicate(self, path: str, author: str) -> str:
        """A copy beside the page, with copies of everything inside it."""
        with self._lock:
            path = self._place(path)
            self._editable(path)
            where = parent_of(path)
            copy = join(where, self.free_name(where, f"{name_of(path)[:90].rstrip()} copy"))
            for page in self._under(path):
                self._store(copy + page[len(path) :], self._read(page), author)
            self._contents({where, *{parent_of(copy + p[len(path) :]) for p in self._under(path)}})
            return copy

    def create(self, parent: str, title: str, text: str, author: str) -> PageDetail:
        """A new page. A page in ``projects`` is a project, and gets a memory page."""
        with self._lock:
            name = clean_name(title)
            path = check(join(self.folder(parent), name))
            self._editable(path)
            if self.exists(path):
                raise PageRefused(f"There is already a page called {name} here.")
            self._store(path, self._fits(text), author)
            folders = {parent_of(path)}
            memory = join(path, MEMORY)
            if parent_of(path).casefold() == PROJECTS and not self.exists(memory):
                self._store(memory, MEMORY_TEXT, author)
                folders.add(path)
            self._contents(folders)
            return self.page(path)

    def add_many(self, pages: Mapping[str, str], author: str) -> dict[str, str]:
        """Writes many new pages, each at a path that is free. Returns those refused, and why.

        One page at a time would list every folder again after each, which is slow for thousands.
        """
        refused: dict[str, str] = {}
        with self._lock:
            taken = {p.casefold() for p in self._paths()}
            made = list(pages.items())
            for path in pages:
                memory = join(path, MEMORY)
                if parent_of(path).casefold() == PROJECTS and memory.casefold() not in taken:
                    made.append((memory, MEMORY_TEXT))
            folders: set[str] = set()
            for at in range(0, len(made), BATCH):
                with self.db.transaction():
                    for path, text in made[at : at + BATCH]:
                        try:
                            if check(path).casefold() in taken:
                                raise PageRefused("There is already a page of that name.")
                            self._editable(path)
                            fitted = self._fits(text)
                            self._write(path, fitted, wait=False)
                        except (PageRefused, PathRefused) as error:
                            refused[path] = str(error)
                            continue
                        self._index(path, fitted)
                        self._remember(path, fitted, author)
                        folders.add(parent_of(path))
            self._contents(folders)
        return refused

    def imported(self) -> dict[str, str]:
        """Pages that came from Notion, by the number they had there."""
        found: dict[str, str] = {}
        for row in self.db.all("SELECT path, props FROM pages WHERE props LIKE '%\"notion\"%'"):
            if number := t.words(json.loads(row["props"]).get("notion")):
                found[number] = row["path"]
        return found

    def folder(self, path: str) -> str:
        """A folder as it is already spelled, so ``Notes`` does not appear beside ``notes``."""
        path = path.strip().strip("/")
        if not path:
            return ""
        path = check(path)
        wanted = path.casefold()
        for at in self._paths():
            while at:
                if at.casefold() == wanted:
                    return at
                at = parent_of(at)
        return path

    def save(self, path: str, text: str, base: str, author: str) -> PageSaved:
        """Stores new text. ``base`` is the version it was written from.

        When the page changed meanwhile both sets of changes are kept: merged where they touch
        different lines, otherwise as a second page beside this one.
        """
        with self._lock:
            path = self.find(path)
            self._editable(path)
            text = self._fits(text)
            current = self._read(path)
            if author != OWNER and t.yes(t.split(current)[0].get("locked")):
                raise PageRefused("The owner locked this page. Ask them to unlock it.")
            merged, copy = False, None
            if base != digest(current) and text != current:
                was = self.db.one(
                    "SELECT text FROM page_history WHERE path = ? AND hash = ? LIMIT 1",
                    (path, base),
                )
                both = t.merge(was["text"], text, current) if was else None
                if both is None:
                    copy = self._copy_beside(path, text, author)
                    text = current
                else:
                    text, merged = both, True
            if text != current:
                self._keep_current(path, current)
                before = self._summary(path)
                self._store(path, text, author)
                if self._summary(path) != before:
                    self._contents({parent_of(path)})
            return PageSaved(page=self.page(path), merged=merged, copy_path=copy)

    def _summary(self, path: str) -> str | None:
        row = self.db.one("SELECT summary FROM pages WHERE path = ?", (path,))
        return row["summary"] if row else None

    def _copy_beside(self, path: str, text: str, author: str) -> str:
        stamp = f"{self.clock.now():%Y-%m-%d %H.%M}"
        name = "Memory" if name_of(path) == MEMORY else name_of(path)[:60].rstrip()
        parent = parent_of(path)
        for number in range(1, 100):
            extra = "" if number == 1 else f", {number}"
            copy = join(parent, f"{name} (other version {stamp}{extra})")
            if not self.exists(copy):
                self._store(copy, text, author)
                self._contents({parent})
                return copy
        raise PageRefused("There are too many other versions of this page.")

    def replace(self, path: str, old: str, new: str, author: str) -> PageSaved:
        """Swaps one passage, which must appear exactly once."""
        with self._lock:
            page = self.page(path)
            old = t.normalise(old)
            count = page.text.count(old) if old else 0
            if not count:
                raise PageRefused("That text is not on the page.")
            if count > 1:
                raise PageRefused(f"That text is on the page {count} times; give more of it.")
            text = page.text.replace(old, t.normalise(new))
            return self.save(page.path, text, page.version, author)

    def append(self, path: str, text: str, heading: str, author: str) -> PageSaved:
        """Adds to the end of the page, or of the section under ``heading``."""
        with self._lock:
            page = self.page(path)
            added = t.normalise(text).strip("\n")
            lines = page.text.rstrip("\n").split("\n") if page.text.strip() else []
            at = len(lines)
            if heading:
                end = section_end(lines, heading)
                if end is None:
                    added = f"## {heading.strip().lstrip('#').strip()}\n\n{added}"
                else:
                    at = end
            # A list item joins the list above it; anything else starts a new paragraph.
            above = lines[at - 1] if at else ""
            joins = _LIST_ITEM.match(added) and _LIST_ITEM.match(above)
            gap = [""] if above.strip() and not joins else []
            rest = lines[at:]
            whole = [*lines[:at], *gap, added, *([""] if rest and rest[0].strip() else []), *rest]
            return self.save(page.path, "\n".join(whole) + "\n", page.version, author)

    def capture(self, text: str, author: str) -> str:
        """Keeps a passing thought in the inbox page, under the day it is lived in."""
        with self._lock:
            if not self.exists(INBOX):
                self.create("", INBOX, "", author)
            now = self.clock.now()
            first, *rest = t.normalise(text).strip().split("\n")
            item = "\n".join([f"- {now:%H:%M} {first}", *[f"  {line}".rstrip() for line in rest]])
            # A thought at 2 AM belongs to the day that is ending.
            return self.append(INBOX, item, logging_day(now).isoformat(), author).page.path

    def set_props(self, path: str, changes: Mapping[str, t.Value], author: str) -> PageSaved:
        with self._lock:
            page = self.page(path)
            return self.save(page.path, t.with_props(page.text, changes), page.version, author)

    # ── moving ────────────────────────────────────────────────────────────────

    def _under(self, path: str) -> list[str]:
        """The page itself, if there is one, and everything inside it."""
        return [p for p in self._paths() if p == path or p.startswith(f"{path}/")]

    def _place(self, path: str) -> str:
        """A page, or a folder that has no page of its own."""
        try:
            return self.find(path)
        except PageMissing:
            folder = self.folder(path)
            if folder and self._under(folder):
                return folder
            raise

    def _occupied(self, path: str) -> bool:
        """Whether a page or a folder of this name is there."""
        wanted = path.casefold()
        return any(f"{p.casefold()}/".startswith(f"{wanted}/") for p in self._paths())

    def move(
        self, path: str, parent: str | None, title: str | None, before: str | None, author: str
    ) -> str:
        """Renames, moves or reorders a page with everything inside it. Links follow it.

        ``before`` names the page it should come in front of; an empty one puts it last.
        """
        with self._lock:
            path = self._place(path)
            self._editable(path)
            self._unlocked(path, author)
            was = parent_of(path)
            where = was if parent is None else self.folder(parent)
            name = name_of(path) if title is None else clean_name(title)
            if name_of(path) == MEMORY and (where, name) != (was, MEMORY):
                raise PageRefused("A project's memory page stays where it is.")
            new = join(where, name)
            if new != path:
                check(new)
                self._editable(new)
                if f"{where}/".startswith(f"{path}/"):
                    raise PageRefused("A page cannot be moved into itself.")
                if new.casefold() != path.casefold() and self._occupied(new):
                    raise PageRefused(f"There is already a page called {name} there.")
                self._rename(path, new, author)
            sections = None
            if not was and not where and name != name_of(path):
                sections = self._renamed_in_sections(name_of(path), name)
            if before is not None:
                self._reorder(where, name, before)
            folders = {where, was, new} if (self.root / new).is_dir() else {where, was}
            self._contents(folders, sections=sections)
            return new

    def _rename(self, old: str, new: str, author: str) -> None:
        moved = {p: new + p[len(old) :] for p in self._under(old)}
        names = self._names()
        # Who links to what, as it stands before anything moves.
        linking: dict[str, dict[str, str]] = defaultdict(dict)
        for row in self.db.all("SELECT source, target FROM page_links"):
            found = self._resolve(row["target"], row["source"], names)
            if found in moved and not generated(row["source"]):
                linking[row["source"]][row["target"]] = moved[found]

        source, target = self.root / old, self.root / new
        file, file_there = file_of(self.root, old), file_of(self.root, new)
        renamed = False
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            if file.exists():
                file.rename(file_there)
                renamed = True
            if source.is_dir():
                source.rename(target)
        except OSError as error:
            if renamed:
                with contextlib.suppress(OSError):
                    file_there.rename(file)
            raise PageRefused("The page could not be moved.") from error
        self._orders.clear()
        for path, at in moved.items():
            kept = self.db.one("SELECT updated_at FROM pages WHERE path = ?", (path,))
            self.db.run("UPDATE page_history SET path = ? WHERE path = ?", (at, path))
            self.db.run("UPDATE tasks SET project = ? WHERE project = ?", (at, path))
            # A block approved in a debrief names its event, so that it can be taken back.
            self.db.run(
                "UPDATE cards SET payload = json_set(payload, '$.page', ?) "
                "WHERE json_extract(payload, '$.page') = ?",
                (at, path),
            )
            self._forget(path)
            self._changed.add(path)
            self._moved[path] = at
            self._forwards[path] = at
            # A page moved back is found where it is, not sent around in a circle.
            self._forwards.pop(at, None)
            self._index(at, self._read(at), kept["updated_at"] if kept else None)

        names = self._names()
        for page, targets in linking.items():
            at = moved.get(page, page)
            swaps: dict[str, str] = {}
            for written, goal in targets.items():
                if self._resolve(written, at, names) != goal:
                    short = name_of(goal)
                    swaps[written] = short if self._resolve(short, at, names) == goal else goal
            text = self._read(at)
            swapped = t.relink(text, swaps.get)
            if swapped != text:
                self._keep_current(at, text)
                self._store(at, swapped, author)

    # ── trash ─────────────────────────────────────────────────────────────────

    def trash(self, path: str, author: str = OWNER) -> str:
        """Moves a page and everything inside it to the vault's ``.trash`` folder."""
        with self._lock:
            path = self._place(path)
            self._editable(path)
            self._unlocked(path, author)
            stamp = f"{self.clock.now():%Y%m%dT%H%M%S}-{secrets.token_hex(3)}"
            bin_ = self.root / TRASH / stamp
            gone = self._under(path)
            try:
                file_of(bin_, path).parent.mkdir(parents=True, exist_ok=True)
                (bin_ / ORIGIN).write_text(path, encoding="utf-8")
                self._carry(self.root, bin_, path)
            except OSError as error:
                raise PageRefused("The page could not be moved to the trash.") from error
            self._orders.clear()
            for page in gone:
                # A new page of the same name starts its own history.
                self.db.run(
                    "UPDATE page_history SET path = ? WHERE path = ?", (f"{stamp}:{page}", page)
                )
                self._forget(page)
                self._changed.add(page)
            self.revision += 1
            self._contents({parent_of(path)})
            return stamp

    @staticmethod
    def _carry(source: Path, target: Path, path: str) -> None:
        """Moves a page's file and its folder from one root to another."""
        if file_of(source, path).exists():
            shutil.move(file_of(source, path), file_of(target, path))
        if (source / path).is_dir():
            shutil.move(source / path, target / path)

    def trashed(self) -> list[TrashedPage]:
        base = self.root / TRASH
        out = []
        for bin_ in sorted(base.iterdir(), reverse=True) if base.is_dir() else []:
            if not re.fullmatch(r"\d{8}T\d{6}-[0-9a-f]{6}", bin_.name):
                continue
            try:
                path = (bin_ / ORIGIN).read_text("utf-8").strip()
            except (OSError, UnicodeDecodeError):
                continue
            pages = [f for f in bin_.rglob("*.md") if f.stem != CONTENTS]
            when = datetime.strptime(bin_.name[:15], "%Y%m%dT%H%M%S").replace(tzinfo=self.clock.tz)
            out.append(
                TrashedPage(
                    id=bin_.name,
                    path=path,
                    title=name_of(path),
                    pages=len(pages),
                    trashed_at=iso(when),
                )
            )
        return out

    def restore(self, trash_id: str) -> str:
        with self._lock:
            item = next((i for i in self.trashed() if i.id == trash_id), None)
            if not item:
                raise PageMissing(trash_id)
            # The path was written by the trash, but anyone may have changed the file since.
            path = check(item.path)
            if self._occupied(path):
                raise PageRefused(f"There is a page called {item.title} there now. Rename that.")
            bin_ = self.root / TRASH / item.id
            try:
                file_of(self.root, path).parent.mkdir(parents=True, exist_ok=True)
                self._carry(bin_, self.root, path)
                (bin_ / ORIGIN).unlink()
            except OSError as error:
                raise PageRefused("The page could not be restored.") from error
            self._orders.clear()
            # Only folders that are now empty go. Anything unexpected stays where it is.
            for folder in sorted((f for f in bin_.rglob("*") if f.is_dir()), reverse=True):
                with contextlib.suppress(OSError):
                    folder.rmdir()
            with contextlib.suppress(OSError):
                bin_.rmdir()
            self.scan()
            for page in self._under(path):
                self.db.run(
                    "UPDATE page_history SET path = ? WHERE path = ?", (page, f"{item.id}:{page}")
                )
            return path

    # ── pictures and other files ──────────────────────────────────────────────

    def add_file(self, name: str, data: bytes) -> str:
        """Keeps a file in the vault, by month. Returns the path a page links to it with."""
        stem, dot, kind = name.replace("\\", "/").rpartition("/")[2].rpartition(".")
        if not dot or not re.fullmatch(r"[A-Za-z0-9]{1,8}", kind) or kind.lower() == "md":
            raise PageRefused("A file needs a name with an ending, such as photo.png.")
        stem = clean_name(" ".join(re.sub(r"[^\w .()-]", " ", stem).split())[:80] or "file")
        folder = self.root / FILES / f"{self.clock.now():%Y-%m}"
        with self._lock:
            number = 1
            while (
                target := folder / f"{stem}{'' if number == 1 else f' {number}'}.{kind.lower()}"
            ).exists():
                number += 1
            draft = target.with_name(f".{secrets.token_hex(6)}.tmp")
            try:
                folder.mkdir(parents=True, exist_ok=True)
                draft.write_bytes(data)
                draft.replace(target)
            except OSError as error:
                with contextlib.suppress(OSError):
                    draft.unlink(missing_ok=True)
                raise PageRefused("The vault folder cannot be written.") from error
            path = target.relative_to(self.root).as_posix()
            self._attached.setdefault(target.name.casefold(), []).append(path)
            return path

    def file(self, target: str, source: str = "") -> Path:
        """The file a page means: by path, else by name, nearest to the page first."""
        wanted = target.strip().lstrip("./").casefold()
        folder = parent_of(source)
        options = [
            p
            for p in self._attached.get(name_of(wanted), [])
            if f"/{p.casefold()}".endswith(f"/{wanted}")
        ]
        if not options:
            raise PageMissing(target)
        best = min(options, key=lambda p: (p.casefold() != wanted, parent_of(p) != folder, p))
        # Only files the scan saw are listed, so nothing hidden or linked from outside is here.
        found = (self.root / best).resolve()
        if not found.is_relative_to(self.root.resolve()) or not found.is_file():
            raise PageMissing(target)
        return found

    def export(self, out: IO[bytes]) -> None:
        """Every page and file as a zip of the vault, as it is. The trash stays behind."""
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
            for folder, names, files in os.walk(self.root):
                here = Path(folder)
                names[:] = [n for n in names if not n.startswith(".")]
                for name in files:
                    file = here / name
                    if not name.startswith(".") and not file.is_symlink():
                        archive.write(file, file.relative_to(self.root).as_posix())

    # ── versions ──────────────────────────────────────────────────────────────

    def _keep_current(self, path: str, text: str) -> None:
        """Keeps the text about to be replaced, unless it is among the versions already."""
        if not self.db.one(
            "SELECT 1 AS x FROM page_history WHERE path = ? AND hash = ?", (path, digest(text))
        ):
            self._remember(path, text, OUTSIDE)

    def _remember(self, path: str, text: str, author: str) -> None:
        now = self.clock.now()
        last = self.db.one(
            "SELECT id, author, saved_at FROM page_history WHERE path = ? AND minor = 0 "
            "ORDER BY id DESC LIMIT 1",
            (path,),
        )
        if last and last["author"] == author and now - parse_iso(last["saved_at"]) < SITTING:
            self.db.run("UPDATE page_history SET minor = 1 WHERE id = ?", (last["id"],))
        self.db.run(
            "INSERT INTO page_history (path, hash, author, saved_at, text) VALUES (?,?,?,?,?)",
            (path, digest(text), author, utc_iso(now), text),
        )
        self.db.run(
            "DELETE FROM page_history WHERE path = ? AND minor = 0 AND id NOT IN (SELECT id FROM "
            "page_history WHERE path = ? AND minor = 0 ORDER BY id DESC LIMIT ?)",
            (path, path, KEEP_VERSIONS),
        )

    def prune(self) -> None:
        self.db.run(
            "DELETE FROM page_history WHERE minor = 1 AND saved_at < ?",
            (utc_iso(self.clock.now() - KEEP_MINOR),),
        )

    def versions(self, path: str) -> list[PageVersion]:
        return [
            PageVersion(id=r["id"], author=r["author"], saved_at=r["saved_at"], size=r["size"])
            for r in self.db.all(
                "SELECT id, author, saved_at, length(text) AS size FROM page_history "
                "WHERE path = ? AND minor = 0 ORDER BY id DESC",
                (self.find(path),),
            )
        ]

    def version_text(self, version_id: int) -> str:
        row = self.db.one("SELECT text FROM page_history WHERE id = ?", (version_id,))
        if not row:
            raise PageMissing(str(version_id))
        return row["text"]

    # ── contents files ────────────────────────────────────────────────────────

    # ── sidebar sections ──────────────────────────────────────────────────────

    def _sections_read(self) -> dict[str, list[str]]:
        """The sections in order, with the names at the top that are in each, as the top folder's
        contents file holds them."""
        try:
            stamp = self._contents_file("").stat().st_mtime_ns
        except OSError:
            return {}
        if self._sections is None or self._sections[0] != stamp:
            try:
                text = t.normalise(self._contents_file("").read_text("utf-8"))
            except (OSError, UnicodeDecodeError):
                return {}
            found = t.split(text)[0].get("categories")
            read: dict[str, list[str]] = {}
            if isinstance(found, dict):
                for key, value in list(found.items())[:CATEGORY_LIMIT]:
                    name = t.words(key)[:40]
                    if name and name.casefold() not in {k.casefold() for k in read}:
                        read[name] = t.items(value)
            self._sections = (stamp, read)
        return self._sections[1]

    def _top_sections(self) -> dict[str, str]:
        """Each name at the top that is in a section, in lower case, with its section."""
        out: dict[str, str] = {}
        for section, names in self._sections_read().items():
            for name in names:
                out.setdefault(name.casefold(), section)
        return out

    def categories(self) -> list[str]:
        """The sidebar's sections, in order."""
        with self._lock:
            return list(self._sections_read())

    def set_categories(self, sections: Iterable[tuple[str, Iterable[str]]]) -> None:
        """Replaces every section. Each name at the top is in one section at most: the first that
        names it. Names of nothing at the top are left out."""
        with self._lock:
            top = {name_of(r.path).casefold(): name_of(r.path) for r in self.rows() if not r.parent}
            kept: dict[str, list[str]] = {}
            taken: set[str] = set()
            for name, names in sections:
                name = " ".join(name.split())
                if not name:
                    raise PageRefused("A category needs a name.")
                if name.casefold() in {k.casefold() for k in kept}:
                    raise PageRefused(f"There are two categories called {name}.")
                kept[name] = []
                for member in names:
                    key = member.casefold()
                    if key in top and key not in taken:
                        taken.add(key)
                        kept[name].append(top[key])
            if len(kept) > CATEGORY_LIMIT:
                raise PageRefused(f"There can be at most {CATEGORY_LIMIT} categories.")
            self._contents({""}, sections=kept)

    def categorize(self, name: str, category: str) -> None:
        """Puts a page at the top of the workspace in a section, which is made if it is new."""
        with self._lock:
            sections = {
                k: [n for n in v if n.casefold() != name.casefold()]
                for k, v in self._sections_read().items()
            }
            found = next((k for k in sections if k.casefold() == category.casefold()), None)
            sections.setdefault(found or " ".join(category.split()), []).append(name)
            self.set_categories(sections.items())

    def _renamed_in_sections(self, old: str, new: str) -> dict[str, list[str]] | None:
        sections = self._sections_read()
        if not any(n.casefold() == old.casefold() for v in sections.values() for n in v):
            return None
        return {
            k: [new if n.casefold() == old.casefold() else n for n in v]
            for k, v in sections.items()
        }

    def _contents_file(self, folder: str) -> Path:
        return self.root / folder / f"{CONTENTS}.md"

    def _notice_order(self, file: Path) -> None:
        """Forgets a folder's order when its contents file was changed by someone else."""
        folder = file.parent.relative_to(self.root).as_posix().removeprefix(".")
        with contextlib.suppress(OSError):
            stamp = file.stat().st_mtime_ns
            if self._orders.get(folder, (stamp, []))[0] != stamp:
                del self._orders[folder]

    def _order(self, folder: str) -> list[str]:
        """The owner's own order for a folder, kept in its contents file."""
        if folder not in self._orders:
            try:
                stamp = self._contents_file(folder).stat().st_mtime_ns
            except OSError:
                return []
            self._orders[folder] = (stamp, self._read_order(folder))
        return self._orders[folder][1]

    def _read_order(self, folder: str) -> list[str]:
        try:
            text = t.normalise(self._contents_file(folder).read_text("utf-8"))
        except (OSError, UnicodeDecodeError):
            return []
        return t.items(t.split(text)[0].get("order"))

    def _reorder(self, folder: str, name: str, before: str) -> None:
        shown = [name_of(r.path) for r in self.rows() if r.parent == folder]
        names = [n for n in shown if n not in (name, MEMORY)]
        at = next((i for i, n in enumerate(names) if n.casefold() == before.casefold()), len(names))
        names.insert(at, name)
        self._contents({folder}, {folder: names})

    def _contents(
        self,
        folders: set[str],
        orders: dict[str, list[str]] | None = None,
        sections: dict[str, list[str]] | None = None,
    ) -> None:
        """Rewrites the contents file of each folder: one line per page, so an agent reads that
        instead of opening every page."""
        # Each folder above counts the pages inside, so it may change as well.
        for folder in list(folders):
            while folder := parent_of(folder):
                folders.add(folder)
        folders = {f for f in folders | {""} if not generated(f) and (self.root / f).is_dir()}
        if not folders:
            return
        inside: dict[str, list[PageRow]] = defaultdict(list)
        for row in self.rows():
            inside[row.parent].append(row)
        counts: Counter[str] = Counter()
        for at in self._paths():
            while at := parent_of(at):
                counts[at] += 1
        for folder in folders:
            order = (orders or {}).get(folder) or self._order(folder)
            kept = (self._sections_read() if sections is None else sections) if not folder else {}
            self._write_contents(folder, inside[folder], order, counts, kept)

    def _write_contents(
        self,
        folder: str,
        rows: list[PageRow],
        order: list[str],
        counts: Counter[str],
        sections: dict[str, list[str]] | None = None,
    ) -> None:
        present = {name_of(r.path).casefold() for r in rows}
        order = [n for n in order if n.casefold() in present]
        place = {n.casefold(): i for i, n in enumerate(order)}
        rows = sorted(rows, key=lambda r: place.get(name_of(r.path).casefold(), len(place)))
        lines = [f"# In {folder or 'this workspace'}", "", CONTENTS_NOTE, ""]
        for row in rows:
            count = counts[row.path]
            more = f" ({count} page{'' if count == 1 else 's'} inside)" if count else ""
            # A folder without a page has nothing to link to.
            link = f"**{row.title}**" if row.folder_only else f"[[{row.path}|{row.title}]]"
            lines.append(f"- {link}{more}{': ' + row.summary if row.summary else ''}")
        text = "\n".join(lines) + "\n"
        if order:
            text = t.with_props(text, {"order": order})
        if sections:
            # A page that went away leaves its section. A section with nothing in it stays.
            names = {name_of(r.path).casefold(): name_of(r.path) for r in rows}
            kept = {
                k: [names[n.casefold()] for n in v if n.casefold() in names]
                for k, v in sections.items()
            }
            text = t.with_props(text, {"categories": kept})
        try:
            file = self._contents_file(folder)
            if file.exists() and t.normalise(file.read_text("utf-8")) == text:
                return
            # Not worth waiting for the disk: after a crash it is written again.
            self._write(join(folder, CONTENTS), text, wait=False)
            self._orders.pop(folder, None)
            if not folder:
                self._sections = None
        except (OSError, UnicodeDecodeError, PageRefused, PathRefused):
            log.warning("a folder's contents file could not be written")
