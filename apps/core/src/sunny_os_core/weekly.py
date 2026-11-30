"""The Sunday check: what broke this week, what went unanswered, what runs out, and the vault.

It reads core's own records and the vault. No model is asked and nothing outside is changed. The
only thing written is the report, in the vault's ``Health checks`` folder.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import os
import posixpath
import re
from collections.abc import Callable
from datetime import datetime, timedelta
from pathlib import Path

from .capabilities import CapabilityRegistry
from .clock import Clock, iso, parse_iso
from .db import Database
from .notes import FOLDER as HERMES_FOLDER
from .notes import STATE_KEY as NOTES_KEY
from .schemas import WeeklyReport, WeeklySection

log = logging.getLogger(__name__)

FOLDER = "Health checks"
REPORT_KEY = "weekly.report"
SLOT_KEY = "weekly.slot"
SUNDAY, HOUR = 6, 4
WINDOW = timedelta(days=7)
EXPIRY_WARNING_DAYS = 30
SHOWN = 15
#: A very large vault is only partly read, and the report says so.
MAX_NOTES = 5000
MAX_NOTE_BYTES = 1_000_000
#: Distinct problems kept per day, so a message that changes every time cannot fill the database.
MAX_PROBLEMS_PER_DAY = 200
MAX_QUESTIONS = 50

QUESTIONS_KEY = "weekly.unanswered"
_LINK = re.compile(r"\[\[([^\]|#\n]+)(?:[#|][^\]\n]*)?\]\]")
_CODE = re.compile(r"```.*?```|`[^`\n]*`", re.DOTALL)


class ProblemLog(logging.Handler):
    """Counts warnings and errors, so the week's can be listed. Messages are scrubbed first."""

    def __init__(self, db: Database, clock: Clock, scrub: Callable[[str], str]) -> None:
        super().__init__(logging.WARNING)
        self.db = db
        self.clock = clock
        self.scrub = scrub

    def emit(self, record: logging.LogRecord) -> None:
        # A log handler must never raise, and a database fault is reported by the other handler.
        with contextlib.suppress(Exception):
            message = record.getMessage()
            if record.exc_info and record.exc_info[0]:
                message = f"{message} ({record.exc_info[0].__name__})"
            message = self.scrub(" ".join(message.split()))
            now = self.clock.now()
            day = now.date().isoformat()
            key = (day, record.name, record.levelname, message)
            changed = self.db.change(
                "UPDATE problems SET count = count + 1, last_ts = ? "
                "WHERE day = ? AND source = ? AND level = ? AND message = ?",
                (iso(now), *key),
            )
            if changed:
                return
            kept = self.db.one("SELECT COUNT(*) AS n FROM problems WHERE day = ?", (day,))
            if kept and kept["n"] >= MAX_PROBLEMS_PER_DAY:
                return
            self.db.run(
                "INSERT INTO problems (day, source, level, message, count, last_ts) "
                "VALUES (?,?,?,?,1,?)",
                (*key, iso(now)),
            )


def note_unanswered(db: Database, clock: Clock, question: str) -> None:
    """A question Sunny could not answer, kept for the weekly check."""
    kept = db.get(QUESTIONS_KEY, [])
    entry = {"ts": iso(clock.now()), "question": question[:200]}
    db.put(QUESTIONS_KEY, [*kept, entry][-MAX_QUESTIONS:])


def last_slot(now: datetime) -> datetime:
    """The latest Sunday 04:00 that is not in the future."""
    slot = (now - timedelta(days=(now.weekday() - SUNDAY) % 7)).replace(
        hour=HOUR, minute=0, second=0, microsecond=0
    )
    return slot if slot <= now else slot - timedelta(days=7)


def _resolves(target: str, folder: str, names: set[str], paths: set[str]) -> bool:
    """Whether a wiki link points at a note. ``folder`` is where the linking note sits."""
    wanted = target.strip().replace("\\", "/").lower().removesuffix(".md")
    # A link with another extension points at an attachment, not a note.
    if not wanted or Path(wanted.rsplit("/", 1)[-1]).suffix:
        return True
    if "/" not in wanted:
        return wanted in names
    if wanted.startswith(("./", "../")):
        return posixpath.normpath(posixpath.join(folder.lower(), wanted)) in paths
    # With a folder: from the top of the vault, or the end of a longer path, as Obsidian reads it.
    wanted = wanted.lstrip("/")
    return any(path == wanted or path.endswith(f"/{wanted}") for path in paths)


def _section(title: str, items: list[str], good: str, found: str) -> WeeklySection:
    more = len(items) - SHOWN
    shown = items[:SHOWN] + ([f"and {more} more"] if more > 0 else [])
    return WeeklySection(title=title, ok=not items, summary=found if items else good, items=shown)


def _plural(count: int, word: str) -> str:
    return f"{count} {word}{'' if count == 1 else 's'}"


class WeeklyCheck:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        capabilities: CapabilityRegistry,
        vault: Path,
        alert: Callable[[str], None],
    ) -> None:
        self.db = db
        self.clock = clock
        self.capabilities = capabilities
        self.vault = vault
        self.alert = alert
        self._lock = asyncio.Lock()

    def latest(self) -> WeeklyReport | None:
        found = self.db.get(REPORT_KEY)
        return WeeklyReport.model_validate(found) if found else None

    async def run_if_due(self) -> bool:
        slot = iso(last_slot(self.clock.now()))
        if self.db.get(SLOT_KEY) == slot:
            return False
        # Marked first: a check that fails is not tried again every few seconds.
        self.db.put(SLOT_KEY, slot)
        report = await self.run()
        if report.to_look_at:
            self.alert(
                f"Weekly check: {_plural(report.to_look_at, 'thing')} to look at. See Settings."
            )
        return True

    async def run(self) -> WeeklyReport:
        async with self._lock:
            await self.capabilities.check()
            now = self.clock.now()
            since = now - WINDOW
            sections = [
                self._errors(since),
                self._connections(),
                self._keys(),
                self._unanswered(since),
                self._failed_work(since),
                await asyncio.to_thread(self._vault),
            ]
            report = WeeklyReport(
                created_at=iso(now),
                to_look_at=sum(not s.ok for s in sections),
                sections=sections,
            )
            try:
                report.file = await asyncio.to_thread(self._write, report, now)
            except OSError as error:
                log.warning("weekly check: report not saved (%s)", type(error).__name__)
            self.db.put(REPORT_KEY, report.model_dump())
            return report

    def _errors(self, since: datetime) -> WeeklySection:
        rows = self.db.all(
            "SELECT source, level, message, SUM(count) AS n FROM problems WHERE day >= ? "
            "GROUP BY source, level, message ORDER BY n DESC",
            (since.date().isoformat(),),
        )
        items = [f"{r['n']} × {r['level'].lower()} in {r['source']}: {r['message']}" for r in rows]
        total = sum(r["n"] for r in rows)
        return _section(
            "Errors and warnings",
            items,
            "Nothing was logged.",
            f"{total} logged this week.",
        )

    def _connections(self) -> WeeklySection:
        failing = [
            f"{c.name}: {c.detail or 'the last check failed'}"
            for c in self.capabilities.list()
            if c.status == "failing"
        ]
        return _section(
            "Connections",
            failing,
            "Everything that is set up answered.",
            f"{_plural(len(failing), 'connection')} not answering.",
        )

    def _keys(self) -> WeeklySection:
        items = []
        for c in self.capabilities.list():
            days = c.expires_in_days
            if days is None or days > EXPIRY_WARNING_DAYS:
                continue
            when = "has expired" if days < 0 else f"expires in {_plural(days, 'day')}"
            items.append(f"{c.name} key {when} ({c.key_expires})")
        known = bool(self.capabilities.expiry)
        return _section(
            "Keys running out",
            items,
            f"None within {EXPIRY_WARNING_DAYS} days."
            if known
            else "No expiry dates are set (SUNNY_OS_KEY_EXPIRY).",
            f"{_plural(len(items), 'key')} to renew.",
        )

    def _unanswered(self, since: datetime) -> WeeklySection:
        items = [
            entry["question"]
            for entry in self.db.get(QUESTIONS_KEY, [])
            if parse_iso(entry["ts"]) >= since
        ]
        return _section(
            "Questions with no answer",
            items,
            "Every question got an answer.",
            f"{_plural(len(items), 'question')} could not be answered.",
        )

    def _failed_work(self, since: datetime) -> WeeklySection:
        start = since.date().isoformat()
        items = [
            f"Notification not sent: {r['title']} ({r['detail']})"
            for r in self.db.all(
                "SELECT title, detail FROM deliveries WHERE status = 'failed' AND created_at >= ?",
                (start,),
            )
        ]
        items += [
            f"Night job {r['job']} failed on {_plural(r['n'], 'night')}"
            for r in self.db.all(
                "SELECT job, COUNT(DISTINCT night) AS n FROM night_runs "
                "WHERE status = 'failed' AND night >= ? GROUP BY job",
                (start,),
            )
        ]
        items += [
            f"Research not finished: {r['topic']}"
            for r in self.db.all(
                "SELECT topic FROM research WHERE status IN ('failed', 'no_sources') "
                "AND created_at >= ?",
                (start,),
            )
        ]
        return _section(
            "Jobs that failed",
            items,
            "Notifications, night jobs and research all went through.",
            f"{_plural(len(items), 'job')} did not finish.",
        )

    def _vault(self) -> WeeklySection:
        title = "Vault"
        if not self.vault.is_dir():
            return _section(title, [str(self.vault)], "", "The vault folder does not exist.")
        problems: list[str] = []
        if not os.access(self.vault, os.W_OK):
            problems.append("The folder cannot be written.")
        notes: list[Path] = []
        for folder, names, files in os.walk(self.vault):
            # Obsidian's own folders, and anything else hidden, are not notes.
            names[:] = [n for n in names if not n.startswith(".")]
            notes += [Path(folder) / f for f in files if f.lower().endswith(".md")]
            if len(notes) > MAX_NOTES:
                problems.append(f"Only the first {MAX_NOTES} notes were read.")
                notes = notes[:MAX_NOTES]
                break
        known = {n.stem.lower() for n in notes}
        paths = {n.relative_to(self.vault).with_suffix("").as_posix().lower() for n in notes}
        for note in notes:
            name = note.relative_to(self.vault)
            # Copied from Hermes: not the owner's to fix, and its shell snippets look like links.
            if name.parts[0] in (HERMES_FOLDER, FOLDER):
                continue
            try:
                if note.is_symlink() or note.stat().st_size > MAX_NOTE_BYTES:
                    continue
                text = note.read_text("utf-8")
            except (OSError, UnicodeDecodeError):
                problems.append(f"Cannot be read: {name.as_posix()}")
                continue
            if not text.strip():
                problems.append(f"Empty note: {name.as_posix()}")
            for target in _LINK.findall(_CODE.sub("", text)):
                if not _resolves(target, name.parent.as_posix(), known, paths):
                    problems.append(f"Broken link in {name.as_posix()}: {target.strip()}")
        copy = self.db.get(NOTES_KEY) or {}
        if copy.get("error"):
            problems.append(f"The Hermes notes copy failed: {copy['error']}")
        problems += [f"Not copied from Hermes: {path}" for path in copy.get("failed", [])]
        return _section(
            title,
            problems,
            f"{_plural(len(notes), 'note')}, nothing wrong found.",
            f"{_plural(len(problems), 'problem')} in {_plural(len(notes), 'note')}.",
        )

    def _write(self, report: WeeklyReport, now: datetime) -> str:
        lines = [f"# Weekly check, {now:%Y-%m-%d}", ""]
        for section in report.sections:
            lines += [f"## {section.title}", "", section.summary, ""]
            # Quoted as code, so text from a log or a question cannot become a link or a heading.
            lines += [f"- `{item.replace('`', chr(39))}`" for item in section.items]
            if section.items:
                lines.append("")
        folder = self.vault / FOLDER
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{now:%Y-%m-%d}.md"
        path.write_text("\n".join(lines), encoding="utf-8")
        return path.relative_to(self.vault).as_posix()
