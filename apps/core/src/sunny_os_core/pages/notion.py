"""Brings a Notion export into the workspace.

Notion exports a workspace as "Markdown & CSV": a zip of one markdown file per page, with the pages
inside a page in a folder of its name, and one CSV file per database, with its rows in such a
folder. Here each becomes a page, a database becomes a page with columns and views, and links,
pictures, callouts and toggles are written the way this workspace writes them.

Each page keeps the number Notion gave it, so the same export, or a later one, can be brought in
again: pages that are here already stay as they are, wherever they were moved to.

Nothing is unpacked to the disk by the names in the zip, so a name cannot lead out of the vault.
"""

from __future__ import annotations

import contextlib
import csv
import io
import posixpath
import re
import tempfile
import unicodedata
import zipfile
from collections import Counter, defaultdict
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from urllib.parse import unquote

from ..schemas import DatabaseColumn, DatabaseInfo, DatabaseView, ImportResult
from . import database
from . import text as t
from .paths import (
    CALENDAR,
    DEPTH_LIMIT,
    GENERATED,
    PROJECTS,
    RESERVED,
    PathRefused,
    join,
    name_of,
    parent_of,
)
from .store import FILES, INBOX, PageRefused, PageStore

#: What an export may hold at most, so a broken or hostile zip cannot fill the disk.
ENTRY_LIMIT = 100_000
TOTAL_LIMIT = 8_000_000_000
TEXT_FILE_LIMIT = 20_000_000
#: Larger files are left out and named in the result.
FILE_LIMIT = 200_000_000
#: How many things that could not be brought in are named.
NAMED = 100
#: Leaves room for the number that tells two pages of one name apart.
NAME_ROOM = 90
CELL_LIMIT = 2000
COLUMN_LIMIT = 40
CHOICE_LIMIT = 100

_NUMBERED = re.compile(r"(?:(.*?)\s+)?([0-9a-f]{32})(_all)?")
_LINK = re.compile(r"(!?)\[((?:[^\[\]\n]|\[[^\[\]\n]*\])*)\]\(((?:[^()\s]|\([^()\s]*\))+)\)")
_NOTION = re.compile(
    r"https?://(?:[\w-]+\.)?notion\.(?:so|com|site)/\S*?([0-9a-f]{32})(?:[?#&]\S*)?$"
)
_CELL_REF = re.compile(r"\(((?:[^()\s]|\([^()\s]*\))+)\)")
_FENCE = re.compile(r"\s*(```|~~~)")
_ICON = re.compile(r'\s*<img src="[^"]*"[^>]*/?>\s*')
#: Folders Notion puts around everything, which are no pages of the owner's.
_WRAPPERS = re.compile(r"(?:private & shared|private|shared|export-[0-9a-f-]{8,}.*)", re.IGNORECASE)
#: Names at the top that mean something to Sunny OS.
_TAKEN = {n.casefold() for n in (*GENERATED, PROJECTS, CALENDAR, FILES, INBOX, "templates")}
#: Properties of a page that Sunny OS reads itself.
_OWN = {
    "icon", "cover", "font", "width", "size", "locked", "favorite", "start", "end", "where",
    "repeat", "until", "skip", "database", "notion", "order",
}  # fmt: skip

_DAYS = ("%B %d, %Y", "%Y-%m-%d", "%Y/%m/%d", "%m/%d/%Y", "%d/%m/%Y", "%b %d, %Y", "%d %B %Y")
_TIMES = ("", " %I:%M %p", " %H:%M")
_ZONE = re.compile(r"\s*\((?:[A-Z]{2,5}|GMT[+-]?[\d:]*|UTC[+-]?[\d:]*)\)$")


@dataclass
class _Node:
    """A page or a database of the export."""

    #: The folder it was in, and its name there without ending or number.
    folder: str
    name: str
    number: str = ""
    page: str = ""
    table: str = ""
    title: str = ""
    text: str = ""
    parent: _Node | None = None
    inside: list[_Node] = field(default_factory=list)
    #: Where it goes. ``kept`` is one that came in before.
    path: str = ""
    kept: bool = False
    #: As a row of a database: its cells as exported, then as properties.
    cells: dict[str, str] = field(default_factory=dict)
    props: dict[str, t.Value] = field(default_factory=dict)
    #: Files its cells named, shown at the end of the page.
    after: list[str] = field(default_factory=list)
    #: As a database: its column names.
    header: list[str] = field(default_factory=list)

    @property
    def base(self) -> str:
        """The folder its links start from."""
        return parent_of(self.page) if self.page else self.folder


# ── the zip ──────────────────────────────────────────────────────────────────


class _Archive:
    """Every file of an export by name. Notion puts large ones as zips inside the zip."""

    def __init__(self, source: Path) -> None:
        self._open: list[zipfile.ZipFile] = []
        self._spare: list[Path] = []
        self.files: dict[str, tuple[zipfile.ZipFile, zipfile.ZipInfo]] = {}
        self._total = 0
        try:
            self._add(source, nested=False)
        except BaseException:
            self.close()
            raise

    def _add(self, source: Path, *, nested: bool) -> None:
        try:
            archive = zipfile.ZipFile(source)
        except (zipfile.BadZipFile, OSError) as error:
            raise PageRefused("That is not a zip file, or it did not arrive whole.") from error
        self._open.append(archive)
        for info in archive.infolist():
            name = _tidy_path(info.filename)
            if info.is_dir() or not name or name.startswith("__MACOSX/"):
                continue
            self._total += info.file_size
            if len(self.files) >= ENTRY_LIMIT or self._total > TOTAL_LIMIT:
                raise PageRefused("That export is too large to bring in at once.")
            if name.lower().endswith(".zip") and not nested and "/" not in name:
                with tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as part:
                    self._spare.append(Path(part.name))
                    try:
                        with archive.open(info) as inner:
                            while chunk := inner.read(1 << 20):
                                part.write(chunk)
                    except (zipfile.BadZipFile, RuntimeError, OSError) as error:
                        raise PageRefused("A part of the export cannot be read.") from error
                self._add(self._spare[-1], nested=True)
                continue
            parts = name.split("/")
            while len(parts) > 1 and _WRAPPERS.fullmatch(parts[0]):
                parts.pop(0)
            self.files.setdefault("/".join(parts), (archive, info))

    def read(self, name: str, limit: int) -> bytes | None:
        """A file's bytes, or None when it is too large or damaged."""
        archive, info = self.files[name]
        if info.file_size > limit:
            return None
        try:
            with archive.open(info) as file:
                data = file.read(limit + 1)
        except (zipfile.BadZipFile, RuntimeError, OSError, NotImplementedError):
            return None
        return data if len(data) <= limit else None

    def close(self) -> None:
        for archive in self._open:
            archive.close()
        for spare in self._spare:
            with contextlib.suppress(OSError):
                spare.unlink(missing_ok=True)


def _tidy_path(name: str) -> str:
    """A name in the zip as a plain relative path, or nothing when it is none."""
    name = unicodedata.normalize("NFC", name.replace("\\", "/"))
    parts = [p for p in name.split("/") if p not in ("", ".")]
    return "" if ".." in parts else "/".join(parts)


# ── names and cells ──────────────────────────────────────────────────────────


def safe_name(title: str) -> str:
    """A title as a page name, with what a file name cannot hold put another way."""
    name = unicodedata.normalize("NFC", title)
    name = re.sub(r"\s*:\s+", " - ", name)
    name = re.sub(r"[\\/|:]", "-", name).replace("[", "(").replace("]", ")").replace('"', "'")
    name = " ".join(re.sub(r"[\x00-\x1f\x7f<>?*#^]", "", name).split())
    name = name.lstrip("._- ")[:NAME_ROOM].rstrip(". ")
    return f"{name} page" if RESERVED.fullmatch(name) else name or "Untitled"


def _column_name(name: str, taken: set[str]) -> str:
    """A column's name with the characters a property may have."""
    name = " ".join(re.sub(r"[^\w -]", " ", name).split())
    name = re.sub(r"^[\W\d_]+", "", name)[:36].rstrip() or "Column"
    if name in _OWN or name.casefold() == "database":
        name = name.capitalize() if name.casefold() != "database" else "Database link"
    number, base = 1, name
    while name.casefold() in taken:
        number += 1
        name = f"{base} {number}"
    taken.add(name.casefold())
    return name


def _moment(text: str, day: str) -> str | None:
    text = _ZONE.sub("", text.strip())
    for clock in _TIMES:
        with contextlib.suppress(ValueError):
            found = datetime.strptime(text, day + clock)
            return found.strftime("%Y-%m-%dT%H:%M" if clock else "%Y-%m-%d")
    return None


def _dates(values: list[str]) -> Callable[[str], tuple[str, str]] | None:
    """How to read a column of dates, when every value is one. Gives the start and the end."""
    parts = [part for value in values for part in value.split("→")]
    for day in _DAYS:
        if all(_moment(part, day) for part in parts):

            def read(value: str, day: str = day) -> tuple[str, str]:
                start, _, end = value.partition("→")
                return _moment(start, day) or "", (_moment(end, day) or "") if end else ""

            return read
    return None


def _number(value: str) -> str | None:
    found = re.fullmatch(r"(-?)\s*[$€£¥]?\s*([\d,]*\.?\d+)\s*(%?)", value.strip())
    return f"{found[1]}{found[2]}{found[3]}" if found else None


_DONE = {"done", "complete", "completed", "archived", "archive", "cancelled", "canceled"}
_FIRST = {"not started", "to do", "todo", "to-do", "backlog", "idea", "inbox"}


def _in_order(choices: list[str]) -> list[str]:
    """Choices as a board shows them: what has not begun first, what is finished last."""
    return sorted(choices, key=lambda c: (c.casefold() in _DONE) - (c.casefold() in _FIRST))


# ── reading the export ───────────────────────────────────────────────────────


class _Import:
    def __init__(self, store: PageStore, archive: _Archive, author: str, into: str) -> None:
        self.store = store
        self.archive = archive
        self.author = author
        self.into = into
        self.nodes: list[_Node] = []
        self.by_file: dict[str, _Node] = {}
        self.by_number: dict[str, _Node] = {}
        self.top: list[_Node] = []
        #: The database whose rows join the owner's projects.
        self.mine: _Node | None = None
        self.skipped: list[str] = []
        self.more = 0
        self.used: set[str] = set()
        self.kept_files: dict[str, str] = {}
        self.names: Counter[str] = Counter()

    def skip(self, what: str) -> None:
        if len(self.skipped) < NAMED:
            self.skipped.append(what)
        else:
            self.more += 1

    def _text(self, name: str) -> str:
        data = self.archive.read(name, TEXT_FILE_LIMIT)
        if data is None:
            self.skip(f"{name} is too large or damaged.")
            return ""
        return t.normalise(data.decode("utf-8", "replace"))

    def gather(self) -> None:
        """Finds the pages and databases, and which is inside which."""
        found: dict[str, _Node] = {}
        for file in sorted(self.archive.files):
            stem, _, kind = file.rpartition(".")
            if kind.lower() not in ("md", "csv") or not stem:
                continue
            folder, base = parent_of(stem), name_of(stem)
            numbered = _NUMBERED.fullmatch(base)
            name = (numbered[1] or "") if numbered else base.removesuffix("_all")
            number = numbered[2] if numbered else ""
            # A database comes as two files, and as one page here.
            key = number or join(folder, name)
            node = found.get(key)
            if not node:
                node = found[key] = _Node(folder, name, number)
                self.nodes.append(node)
            if kind.lower() == "md":
                node.page = file
            elif not node.table or base.endswith("_all"):
                # The one marked "all" has the rows and columns a view would hide.
                node.table = file
            self.by_file[file] = node
            if number:
                self.by_number[number] = node
        if not self.nodes:
            raise PageRefused(
                "There are no pages in that file. When exporting from Notion, choose the format "
                "Markdown & CSV."
            )
        holders: dict[str, _Node] = {}
        for node in self.nodes:
            if node.number:
                holders.setdefault(join(node.folder, f"{node.name} {node.number}".strip()), node)
        for node in self.nodes:
            holders.setdefault(join(node.folder, node.name), node)
        for node in list(self.nodes):
            self._place_in(node, holders)
        for node in self.nodes:
            self._read(node)

    def _place_in(self, node: _Node, holders: dict[str, _Node]) -> None:
        """Puts a page under the one whose folder it was in. A teamspace's folder becomes a page."""
        holder = holders.get(node.folder) if node.folder else None
        if node.folder and (not holder or holder is node):
            holder = _Node(parent_of(node.folder), name_of(node.folder))
            holders[node.folder] = holder
            self.nodes.append(holder)
            self._place_in(holder, holders)
        node.parent = holder
        (holder.inside if holder else self.top).append(node)

    def _read(self, node: _Node) -> None:
        node.title = node.name
        if node.page:
            text = self._text(node.page)
            first, _, rest = text.partition("\n")
            if first.startswith("# "):
                node.title, text = first[2:].strip() or node.name, rest
            node.text = text.lstrip("\n")
        node.title = node.title or "Untitled"

    # ── where each goes ───────────────────────────────────────────────────────

    def place(self, *, projects: bool) -> None:
        here = self.store.imported()
        rows = self.store.rows()
        taken = {r.path.casefold() for r in rows}
        pages = {r.path.casefold(): r.path for r in rows if not r.folder_only}
        self.mine = mine = self._projects() if projects else None
        own = self.store.folder(PROJECTS)

        def free(parent: str, title: str) -> str:
            name = safe_name(title)
            if not parent and name.casefold() in _TAKEN:
                name = f"{name} (Notion)"
            number, base = 1, name
            while join(parent, name).casefold() in taken:
                number += 1
                name = f"{base} {number}"
            taken.add(join(parent, name).casefold())
            return join(parent, name)

        def walk(nodes: list[_Node], parent: str) -> None:
            # What would be deeper than pages may go stays together at the deepest place.
            parent = "/".join(parent.split("/")[: DEPTH_LIMIT - 2])
            for node in nodes:
                if node.number and node.number in here:
                    node.path, node.kept = here[node.number], True
                elif node is mine:
                    node.path, node.kept = own, own.casefold() in pages
                else:
                    node.path = free(parent, node.title)
                walk(node.inside, node.path)

        walk(self.top, self.store.folder(self.into))
        new = [n.path for n in self.nodes if not n.kept]
        self.names = Counter(name_of(p).casefold() for p in (*pages.values(), *new))

    def _projects(self) -> _Node | None:
        """The database called Projects nearest the top, whose rows are the owner's projects."""
        level = self.top
        while level:
            for node in level:
                if node.table and node.title.strip().casefold() == PROJECTS:
                    return node
            level = [inner for node in level for inner in node.inside]
        return None

    # ── links and text ────────────────────────────────────────────────────────

    def _target(self, target: str, folder: str) -> _Node | str | None:
        """What a link in the export leads to: a page, the name of a file, or nothing in it."""
        if found := _NOTION.match(target):
            return self.by_number.get(found[1])
        if re.match(r"[a-z][a-z0-9+.-]*:", target, re.IGNORECASE):
            return None
        plain = unicodedata.normalize("NFC", unquote(target.partition("#")[0]))
        name = posixpath.normpath(posixpath.join(folder, plain)) if plain else ""
        if name in self.by_file:
            return self.by_file[name]
        return name if name in self.archive.files else None

    def _wiki(self, node: _Node, words: str, *, in_table: bool = False) -> str:
        name = name_of(node.path)
        target = name if self.names[name.casefold()] < 2 else node.path
        words = " ".join(re.sub(r"[\[\]|]", " ", words).split())
        bar = "\\|" if in_table else "|"
        return f"[[{target}]]" if words in ("", name) else f"[[{target}{bar}{words}]]"

    def _keep_file(self, name: str) -> str | None:
        """Puts a file of the export in the vault, once."""
        self.used.add(name)
        if name not in self.kept_files:
            data = self.archive.read(name, FILE_LIMIT)
            if data is None:
                self.skip(f"{name} is too large or damaged.")
                return None
            try:
                self.kept_files[name] = self.store.add_file(name_of(name), data)
            except (PageRefused, PathRefused) as error:
                self.skip(f"{name}: {error}")
                return None
        return self.kept_files[name]

    def _line(self, line: str, folder: str) -> str:
        in_table = line.lstrip().startswith("|")

        def swap(found: re.Match[str]) -> str:
            picture, words, target = found[1], found[2], found[3]
            at = self._target(target, folder)
            if isinstance(at, _Node):
                return self._wiki(at, words, in_table=in_table)
            if at is None:
                return found[0]
            kept = self._keep_file(at)
            if kept is None:
                return found[0]
            alone = line.strip() == found[0]
            if picture or alone:
                plain = words.strip()
                same = plain in ("", name_of(at), unquote(target)) or "|" in plain or "]" in plain
                return f"![[{kept}]]" if same or in_table else f"![[{kept}|{plain}]]"
            return f"[{words}]({kept.replace(' ', '%20')})"

        return _LINK.sub(swap, line)

    def convert(self, text: str, folder: str) -> str:
        """A page's text in this workspace's markdown. Code is left as it is."""
        out: list[str] = []
        lines = iter(text.split("\n"))
        fence = ""
        for line in lines:
            mark = _FENCE.match(line)
            if fence:
                out.append(line)
                if mark and mark[1] == fence:
                    fence = ""
            elif mark:
                fence = mark[1]
                out.append(line)
            elif line.strip() == "<aside>":
                out += self._callout(line, lines, folder)
            elif line.strip().startswith("<details>"):
                out += self._toggle(line, lines, folder)
            else:
                out.append(self._line(line, folder))
        return "\n".join(out).strip("\n") + "\n" if any(x.strip() for x in out) else ""

    @staticmethod
    def _until(lines: Iterator[str], opens: str, closes: str) -> list[str]:
        inside: list[str] = []
        depth = 1
        for line in lines:
            depth += line.strip().startswith(opens)
            depth -= line.strip() == closes
            if not depth:
                break
            inside.append(line)
        return inside

    def _body(self, inside: list[str], indent: str, folder: str) -> list[str]:
        text = self.convert("\n".join(x.removeprefix(indent) for x in inside), folder)
        return text.strip("\n").split("\n")

    def _callout(self, line: str, lines: Iterator[str], folder: str) -> list[str]:
        indent = line[: len(line) - len(line.lstrip())]
        inside = self._until(lines, "<aside>", "</aside>")
        while inside and (not inside[0].strip() or _ICON.fullmatch(inside[0])):
            inside.pop(0)
        # Its icon may stand on a line of its own above the words.
        if len(inside) > 1 and not re.search(r"\w", inside[0]) and len(inside[0].strip()) <= 8:
            icon = inside.pop(0).strip()
            while inside and not inside[0].strip():
                inside.pop(0)
            inside[:1] = [f"{indent}{icon} {inside[0].strip()}"] if inside else [indent + icon]
        first, *rest = self._body(inside, indent, folder)
        return [f"{indent}> {x}".rstrip() for x in (f"[!note] {first}", *rest)]

    def _toggle(self, line: str, lines: Iterator[str], folder: str) -> list[str]:
        indent = line[: len(line) - len(line.lstrip())]
        inside = self._until(lines, "<details", "</details>")
        whole = "\n".join([line.strip().removeprefix("<details>"), *inside])
        title, found, rest = whole.partition("</summary>")
        if not found:
            title, rest = "", whole
        words = " ".join(re.sub(r"<[^>]*>", "", title).split()) or "Toggle"
        body = self._body(rest.split("\n"), indent, folder)
        return [f"{indent}> {x}".rstrip() for x in (f"[!toggle]- {words}", *body)]

    # ── databases ─────────────────────────────────────────────────────────────

    def rows(self, node: _Node) -> None:
        """Gives each row of a database its cells, and a page where it has none."""
        text = self._text(node.table)
        # A cell may hold a whole essay, which the reader's own limit would refuse.
        csv.field_size_limit(TEXT_FILE_LIMIT)
        try:
            table = [r for r in csv.reader(io.StringIO(text)) if any(c.strip() for c in r)]
        except csv.Error as error:
            self.skip(f"The columns of {node.table} cannot be read: {error}.")
            return
        if not table:
            return
        pages = [n for n in node.inside if n.page]
        titles = {n.title for n in pages}
        # The name comes first, unless another column holds more of the pages' names.
        name = max(
            range(len(table[0])),
            key=lambda i: (sum(len(r) > i and r[i].strip() in titles for r in table[1:]), -i),
        )
        node.header = [c.strip() for i, c in enumerate(table[0]) if i != name]
        left: dict[str, list[dict[str, str]]] = defaultdict(list)
        for row in table[1:]:
            cells = [c for i, c in enumerate(row) if i != name]
            title = row[name].strip() if len(row) > name else ""
            left[title or "Untitled"].append(dict(zip(node.header, cells, strict=False)))
        for page in pages:
            self._head(page, node.header, left[page.title])
        for title, rest in left.items():
            for number, values in enumerate(rest):
                made = _Node(node.folder, title, title=title, parent=node, cells=values)
                if node.number:
                    made.number = f"{node.number}/{title}{f'/{number}' if number else ''}"[:150]
                node.inside.append(made)
                self.nodes.append(made)

    @staticmethod
    def _head(node: _Node, header: list[str], rows: list[dict[str, str]]) -> None:
        """Takes the lines "Column: value" off the top of a row's page."""
        lines = node.text.split("\n")
        cells: dict[str, str] = {}
        at = 0
        while at < len(lines):
            # A column's own name may hold a colon, so the names are tried rather than split at.
            name = next(
                (h for h in header if h not in cells and lines[at].startswith(f"{h}:")), None
            )
            if name is None:
                break
            cells[name] = lines[at][len(name) + 1 :].strip()
            at += 1
            row = next((r for r in rows if r.get(name, "").startswith(f"{cells[name]}\n")), None)
            if row:
                # A value of several lines goes on below, and the CSV has it whole.
                more = row[name].split("\n")[1:]
                if lines[at : at + len(more)] == more:
                    cells[name] = row[name]
                    at += len(more)

        def alike(row: dict[str, str]) -> int:
            return sum(row.get(k, "").strip() == v for k, v in cells.items())

        if rows:
            row = max(rows, key=alike)
            rows.remove(row)
            # What the page itself says comes first: its links can be followed from there.
            cells = {**{k: v for k, v in row.items() if v.strip()}, **cells}
        node.cells = cells
        node.text = "\n".join(lines[at:]).lstrip("\n")

    def database(self, node: _Node) -> DatabaseInfo:
        """A database's columns and views. The cells become properties of its rows' pages."""
        rows = [n for n in node.inside if n.page or n.cells]
        if node is self.mine:
            # The owner's projects have a status already, and one is enough.
            for each in (node, *rows):
                each.header = ["status" if h == "Status" else h for h in each.header]
                if "Status" in each.cells:
                    each.cells["status"] = each.cells.pop("Status")
        taken = {"name"}
        columns: list[DatabaseColumn] = []
        for header in node.header:
            if len(columns) < COLUMN_LIMIT - 1:
                columns += self._column(header, rows, taken)
                continue
            for row in rows:
                if value := row.cells.get(header, "").strip():
                    row.text = f"**{header}**: {value}\n\n{row.text}"
        if node is self.mine:
            # The words the owner's projects use stay ones that can be picked.
            used = {r.status for r in self.store.rows() if r.project and r.status}
            for column in columns:
                if column.name == "status" and column.kind == "select":
                    have = {o.casefold() for o in column.options}
                    more = sorted(u for u in used if u.casefold() not in have)
                    column.options = _in_order([*column.options, *more])
        views = [DatabaseView(name="Table", kind="table")]
        choices = [c for c in columns if c.kind == "select"]
        choices.sort(key=lambda c: c.name.casefold() != "status")
        if choices:
            views.append(DatabaseView(name="Board", kind="board", group=choices[0].name))
        if dated := next((c for c in columns if c.kind == "date"), None):
            views.append(DatabaseView(name="Calendar", kind="calendar", date=dated.name))
        return DatabaseInfo(columns=columns, views=views)

    def _column(self, header: str, rows: list[_Node], taken: set[str]) -> list[DatabaseColumn]:
        """What kind of column this was, told from its values: the export does not say."""
        filled = [(row, v) for row in rows if (v := row.cells.get(header, "").strip())]
        values = [v for _, v in filled]
        name = _column_name(header, taken)

        def put(read: Callable[[str], str | list[str] | None], key: str = name) -> None:
            for row, cell in filled:
                if value := read(cell):
                    row.props[key] = value

        if not values:
            return [DatabaseColumn(name=name)]
        if {*values} <= {"Yes", "No"}:
            put(lambda v: "true" if v == "Yes" else None)
            return [DatabaseColumn(name=name, kind="checkbox")]
        if read := _dates(values):
            put(lambda v: read(v)[0])
            made = [DatabaseColumn(name=name, kind="date")]
            if any("→" in v for v in values):
                end = _column_name(f"{name[:32]} end", taken)
                put(lambda v: read(v)[1], end)
                made.append(DatabaseColumn(name=end, kind="date"))
            return made
        if all(_number(v) for v in values):
            put(_number)
            return [DatabaseColumn(name=name, kind="number")]
        refs = [(row, *self._refs(v, row)) for row, v in filled]
        if sum(bool(found) for _, found, _ in refs) * 2 > len(refs):
            return [self._named(name, header, refs)]
        if all(re.fullmatch(r"https?://\S+", v) for v in values):
            put(lambda v: v[:CELL_LIMIT])
            return [DatabaseColumn(name=name, kind="url")]
        tokens = Counter(x for v in values for x in _listed(v))
        short = len(tokens) <= CHOICE_LIMIT and all(len(x) <= 40 for x in tokens)
        tagged = re.search(r"\b(types?|tags?|categor\w*|labels?|genres?)\b", header, re.IGNORECASE)
        if (
            short
            and any(len(_listed(v)) > 1 for v in values)
            and (tagged or tokens.total() >= 2 * len(tokens))
        ):
            put(_listed)
            return [DatabaseColumn(name=name, kind="multi", options=[*tokens])]
        whole = [*dict.fromkeys(values)]
        chosen = tagged or re.search(r"\b(status|priority|stage|state)\b", header, re.IGNORECASE)
        if (
            len(whole) <= 30
            and all(len(v) <= 40 and "\n" not in v for v in whole)
            and (chosen or len(values) >= max(4, 2 * len(whole)))
        ):
            put(lambda v: v)
            return [DatabaseColumn(name=name, kind="select", options=_in_order(whole))]
        for row, cell in filled:
            if len(cell) > CELL_LIMIT or cell.count("\n") > 2:
                # Too long for a cell, so it heads the page instead.
                row.text = f"**{header}**\n\n{cell}\n\n{row.text}"
            elif not row.kept:
                row.props[name] = self._line(" ".join(cell.split()), row.base)[:CELL_LIMIT]
        return [DatabaseColumn(name=name)]

    def _refs(self, cell: str, row: _Node) -> tuple[list[_Node | str], str]:
        """The pages and files a cell names, such as "Sails (../Parts/Sails 1a2b.md)", and the
        rest of it: what leads nowhere in this export."""
        # Written from the row's page, from its database, or from the top of the export.
        places = (row.base, row.parent.folder if row.parent else "", "")

        def lead(target: str) -> _Node | str | None:
            for place in places:
                if goal := self._target(target, place):
                    return goal
            return None

        found: list[_Node | str] = []
        rest: list[str] = []
        at = 0
        for named in _CELL_REF.finditer(cell):
            goal = lead(named[1])
            if goal:
                found.append(goal)
            else:
                rest.append(cell[at : named.end()])
            at = named.end()
        # Files are named by their path alone, with commas between them.
        for piece in _listed(cell[at:]):
            goal = lead(piece) if "." in piece else None
            if goal:
                found.append(goal)
            else:
                rest.append(piece)
        return found, ", ".join(r.strip(" ,") for r in rest)

    def _named(
        self, name: str, header: str, refs: list[tuple[_Node, list[_Node | str], str]]
    ) -> DatabaseColumn:
        """A column of pages or files. A file is shown on the row's page and named in the cell."""
        kind = "text"
        for row, found, rest in refs:
            pages = [at.path for at in found if isinstance(at, _Node)]
            if pages:
                kind = "page"
            if row.kept:
                # It has its files from the import that brought it.
                continue
            files = [kept for at in found if isinstance(at, str) and (kept := self._keep_file(at))]
            row.after += [f"![[{kept}]]" for kept in files]
            if pages:
                row.props[name] = pages[0] if len(pages) == 1 else pages[:CHOICE_LIMIT]
            elif files:
                row.props[name] = ", ".join(map(name_of, files))[:CELL_LIMIT]
            if rest:
                # Such as a page that was not exported. Its name stays on the row's page.
                row.text = f"**{header}**: {rest}\n\n{row.text}"
        return DatabaseColumn.model_validate({"name": name, "kind": kind})

    # ── the whole page ────────────────────────────────────────────────────────

    def page(self, node: _Node, info: DatabaseInfo | None) -> str:
        props: dict[str, t.Value] = {"notion": node.number} if node.number else {}
        props |= node.props
        if info:
            props["database"] = database.kept(info)
        parts = [self.convert(node.text, node.base).rstrip("\n"), *node.after]
        if len(node.title) > NAME_ROOM:
            parts.insert(0, f"# {node.title}")
        body = "\n\n".join(filter(None, parts))
        # Put together here rather than set on the text: a page that begins with a line across
        # would have what is under it taken for properties.
        return t.with_props("", props) + (f"{body}\n" if body else "")


def _listed(value: str) -> list[str]:
    return [x for part in value.split(",") if (x := part.strip())]


def _roots(new: Iterable[str]) -> list[str]:
    """The pages to put in the trash to take an import back. What is inside them goes along.

    Never the projects folder itself, which may hold the owner's own.
    """
    inside = set(new) - {PROJECTS}
    return sorted(p for p in inside if parent_of(p) not in inside)


def bring_in(
    store: PageStore, source: Path, author: str, *, into: str = "", projects: bool = True
) -> ImportResult:
    """Reads an export and writes its pages. Pages that came in before are left as they are."""
    archive = _Archive(source)
    try:
        work = _Import(store, archive, author, into)
        work.gather()
        tables = [n for n in work.nodes if n.table]
        for node in tables:
            work.rows(node)
        work.place(projects=projects)
        infos = {id(n): work.database(n) for n in tables}
        new = [n for n in work.nodes if not n.kept]
        refused = store.add_many({n.path: work.page(n, infos.get(id(n))) for n in new}, author)
        for path, why in refused.items():
            work.skip(f"{path}: {why}")
        for node in tables:
            # The owner's own projects page was there first, and may not be a database yet.
            if node.kept and node.path.casefold() == PROJECTS:
                database.begin(store, node.path, infos[id(node)], author)
        for name in sorted(archive.files.keys() - work.by_file.keys() - work.used):
            if name_of(name) != "index.html":
                work.skip(f"{name} is not used on any page.")
        made = [n for n in new if n.path not in refused]
        return ImportResult(
            pages=len(made),
            databases=sum(id(n) in infos for n in made),
            projects=sum(parent_of(n.path).casefold() == PROJECTS for n in made),
            files=len(work.kept_files),
            kept=len(work.nodes) - len(new),
            roots=_roots(n.path for n in made),
            skipped=work.skipped,
            more=work.more,
        )
    finally:
        archive.close()
