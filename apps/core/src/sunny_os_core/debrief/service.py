"""Debrief generation. Deterministic sections come straight from data."""

from __future__ import annotations

import contextlib
import json
import logging
import secrets
from datetime import date, datetime, time, timedelta
from pathlib import Path

from ..adapters import SourceError, Unconfigured
from ..adapters.calendar import CalendarAdapter
from ..adapters.weather import WeatherAdapter
from ..clock import (
    Clock,
    clock12,
    default_debrief_mode,
    iso,
    logging_day,
    parse_iso,
)
from ..db import Database
from ..health.hints import hm
from ..health.service import HealthService
from ..money.service import MoneyService
from ..pages.calendar import SunnyCalendar
from ..pages.store import PageMissing
from ..schemas import (
    CalendarEvent,
    Card,
    Debrief,
    DebriefIndex,
    DebriefLine,
    DebriefSection,
    EventIn,
)
from ..sleep.engine import SLEEPING
from ..sleep.service import SleepService
from ..tasks import TaskStore
from .checkin import Checkins
from .dump import Dumps
from .render import export

log = logging.getLogger(__name__)

REUSE = timedelta(minutes=15)
PREWARM = timedelta(minutes=10)
FREE_FROM, FREE_UNTIL, FREE_MINIMUM = time(8), time(20), timedelta(hours=2)


def _clock(value: str) -> str:
    return clock12(parse_iso(value))


def _when(event: CalendarEvent) -> str:
    return "all day" if event.all_day else _clock(event.start)


def _block_title(card: str) -> str:
    """``Sat 9:00 AM-12:00 PM  Homework block`` without its times, which the event itself holds."""
    return (card.partition("  ")[2] or card).strip()[:100]


def _text(*lines: str) -> list[DebriefLine]:
    return [DebriefLine(text=line) for line in lines]


class DebriefService:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        vault: Path,
        calendar: CalendarAdapter,
        weather: WeatherAdapter,
        health: HealthService,
        money: MoneyService,
        tasks: TaskStore,
        sleep: SleepService,
        checkins: Checkins,
        dumps: Dumps,
        own: SunnyCalendar,
    ) -> None:
        self.db = db
        self.clock = clock
        self.vault = vault
        self.calendar = calendar
        self.weather = weather
        self.health = health
        self.money = money
        self.tasks = tasks
        self.sleep = sleep
        self.checkins = checkins
        self.dumps = dumps
        self.own = own

    # ── shared data ───────────────────────────────────────────────────────────

    async def events_between(self, start: datetime, end: datetime) -> list[CalendarEvent]:
        """Sunny's own events and those of every linked calendar."""
        return await self.calendar.events(start, end)

    async def _day_events(self, day: date) -> tuple[list[CalendarEvent], str | None]:
        start = datetime.combine(day, time(0), self.clock.tz)
        try:
            return await self.events_between(start, start + timedelta(hours=23, minutes=59)), None
        except (Unconfigured, SourceError) as error:
            return [], f"calendar unavailable: {error}"

    def free_blocks(
        self, day: date, events: list[CalendarEvent]
    ) -> list[tuple[datetime, datetime]]:
        cursor = datetime.combine(day, FREE_FROM, self.clock.tz)
        end = datetime.combine(day, FREE_UNTIL, self.clock.tz)
        free = []
        for event in events:
            if event.all_day:
                # A birthday or a holiday takes no hours.
                continue
            begin, finish = parse_iso(event.start), parse_iso(event.end)
            if min(begin, end) - cursor >= FREE_MINIMUM:
                free.append((cursor, min(begin, end)))
            cursor = max(cursor, finish)
        if end - cursor >= FREE_MINIMUM:
            free.append((cursor, end))
        return free

    # ── cards ─────────────────────────────────────────────────────────────────

    def add_card(self, kind: str, title: str, detail: str, payload: dict | None = None) -> str:
        card_id = f"{kind}:{secrets.token_hex(6)}"
        now = self.clock.now()
        self.db.run(
            "INSERT INTO cards (id, day, kind, title, detail, payload, updated_at) "
            "VALUES (?,?,?,?,?,?,?)",
            (
                card_id,
                logging_day(now).isoformat(),
                kind,
                title,
                detail,
                json.dumps(payload or {}),
                iso(now),
            ),
        )
        return card_id

    @staticmethod
    def _card(card_id: str, kind: str, title: str, detail: str, status: str) -> Card:
        return Card(
            id=card_id,
            kind=kind,  # type: ignore[arg-type]
            title=title,
            detail=detail,
            status=status,  # type: ignore[arg-type]
            actions=["approve", "dismiss"] if status == "open" else ["revert"],
        )

    def _cards(self, kind: str, day: date) -> list[DebriefLine]:
        """Open cards, plus ones decided today so they can still be reverted."""
        rows = self.db.all(
            "SELECT * FROM cards WHERE kind = ? AND (status = 'open' OR updated_at >= ?) "
            "ORDER BY updated_at",
            (kind, day.isoformat()),
        )
        return [
            DebriefLine(card=self._card(r["id"], kind, r["title"], r["detail"], r["status"]))
            for r in rows
        ]

    def act(self, card_id: str, action: str) -> Card:
        now = iso(self.clock.now())
        status = {"approve": "approved", "dismiss": "dismissed", "revert": "open"}[action]
        if card_id.startswith("fact:"):
            fact_id = card_id.removeprefix("fact:")
            row = self.db.one("SELECT * FROM facts WHERE id = ?", (fact_id,))
            if not row:
                raise KeyError(card_id)
            stored = {"approved": "filed", "dismissed": "dismissed", "open": "pending"}[status]
            self.db.run("UPDATE facts SET status = ? WHERE id = ?", (stored, fact_id))
            return self._card(card_id, "fact", row["text"], row["kind"], status)
        row = self.db.one("SELECT * FROM cards WHERE id = ?", (card_id,))
        if not row:
            raise KeyError(card_id)
        if row["kind"] == "suggestion":
            self._keep_block(row, status == "approved")
        self.db.run(
            "UPDATE cards SET status = ?, updated_at = ? WHERE id = ?", (status, now, card_id)
        )
        return self._card(card_id, row["kind"], row["title"], row["detail"], status)

    def _keep_block(self, card: dict, wanted: bool) -> None:
        """Puts an approved block in Sunny's own calendar, or takes it out again. Nothing is
        written to a linked calendar."""
        payload = json.loads(card["payload"])
        page = payload.pop("page", None)
        if page and not wanted:
            # Already gone when the owner removed it on the Calendar page.
            with contextlib.suppress(PageMissing):
                self.own.store.trash(page)
        elif wanted and not page and payload.get("start"):
            payload["page"] = self.own.add(
                EventIn(
                    title=_block_title(card["title"]),
                    start=self._minute(payload["start"]),
                    end=self._minute(payload["end"]),
                ),
                "Sunny",
            )
        else:
            return
        self.db.run("UPDATE cards SET payload = ? WHERE id = ?", (json.dumps(payload), card["id"]))

    def _minute(self, stamp: str) -> str:
        return f"{self.clock.local(parse_iso(stamp)):%Y-%m-%dT%H:%M}"

    def adopt_blocks(self) -> None:
        """Moves blocks approved before Sunny had its own calendar into it, once."""
        for row in self.db.all("SELECT * FROM local_events"):
            card = self.db.one("SELECT * FROM cards WHERE id = ?", (row["id"],))
            if card:
                self._keep_block(card, True)
            self.db.run("DELETE FROM local_events WHERE id = ?", (row["id"],))

    async def _suggest_blocks(self, day: date) -> None:
        """One work block for the nearest dated task, in the first free gap before it is due."""
        if self.db.one(
            "SELECT 1 AS x FROM cards WHERE kind = 'suggestion' AND day = ?", (day.isoformat(),)
        ):
            return
        task = next((t for t in self.tasks.open() if t.due and t.due > day.isoformat()), None)
        if not task or not task.due:
            return
        for offset in range(0, 6):
            when = day + timedelta(days=offset)
            if when.isoformat() >= task.due:
                return
            events, problem = await self._day_events(when)
            if problem:
                return
            free = [b for b in self.free_blocks(when, events) if b[0] > self.clock.now()]
            if free:
                start = free[0][0]
                end = min(free[0][1], start + timedelta(hours=3))
                self.add_card(
                    "suggestion",
                    f"{start:%a} {clock12(start)}-{clock12(end)}  {task.title} block",
                    f"due {date.fromisoformat(task.due):%a}",
                    {"start": iso(start), "end": iso(end)},
                )
                return

    # ── morning ───────────────────────────────────────────────────────────────

    def _sleep_lines(self, day: date) -> list[DebriefLine]:
        night = day - timedelta(days=1)
        record = next((d for d in self.health.days(40) if d.day == night.isoformat()), None)
        session = self.sleep.session(night)
        lines: list[DebriefLine] = []
        if record and record.sleep_minutes is not None:
            parts = [hm(record.sleep_minutes)]
            if record.sleep_quality is not None:
                parts.append(f"quality {record.sleep_quality}")
            if record.readiness is not None:
                parts.append(f"readiness {record.readiness}")
            lines += _text("  ".join(parts))
        elif session and session["end_ts"]:
            length = parse_iso(session["end_ts"]) - parse_iso(session["start_ts"])
            lines += _text(f"{hm(length.total_seconds() / 60)}  from sleep mode, no watch data")
        else:
            lines += _text("no sleep data")
        if not session and self.sleep.engine.state != SLEEPING:
            lines.append(
                DebriefLine(
                    card=Card(
                        id=f"action:night-{night.isoformat()}",
                        kind="action",
                        title="Sleep mode never started overnight",
                        detail="Night jobs did not run.",
                        actions=["run"]
                        if day == logging_day(self.clock.now())
                        and not self.db.one(
                            "SELECT 1 AS x FROM night_runs WHERE night >= ?", (night.isoformat(),)
                        )
                        else [],
                    )
                )
            )
        return lines

    def _overnight_lines(self, day: date) -> list[DebriefLine]:
        night = day - timedelta(days=1)
        runs = self.db.all(
            "SELECT job, status FROM night_runs WHERE night >= ? AND night <= ?",
            (night.isoformat(), day.isoformat()),
        )
        if not runs:
            return _text("no jobs ran")
        ok = {r["job"] for r in runs if r["status"] == "ok"}
        failed = {r["job"] for r in runs} - ok
        summary = f"{len(ok)} jobs ran" + (f" · {len(failed)} failed" if failed else "")
        lines = _text(summary)
        for row in self.db.all(
            "SELECT * FROM research WHERE status = 'done' AND finished_at >= ? "
            "ORDER BY finished_at",
            (night.isoformat(),),
        ):
            lines.append(
                DebriefLine(
                    card=Card(
                        id=f"report:{row['id']}",
                        kind="report",
                        title=f"research {row['topic']}, {row['sources']} sources",
                        detail=row["summary"],
                        actions=["report"],
                    )
                )
            )
        return lines

    async def _money_lines(self) -> list[DebriefLine]:
        data = await self.money.overview()
        if data.status != "ok":
            return _text(
                "money source not configured"
                if data.status == "unconfigured"
                else "money source unavailable"
            )
        today = self.clock.now().date()
        week = (today + timedelta(days=7)).isoformat()
        lines = [
            DebriefLine(text=f"bill {b.name} ${b.amount:,.2f} due {date.fromisoformat(b.due):%a}")
            for b in data.bills
            if b.due <= week
        ]
        lines += [
            DebriefLine(text=f"unusual {f.merchant} ${f.amount:,.2f} · {f.reason}")
            for f in data.flags
        ]
        return lines or _text("no bills due this week · no unusual charges")

    async def _today_lines(self, day: date) -> list[DebriefLine]:
        events, problem = await self._day_events(day)
        if problem:
            return _text(problem)
        rows = [(e.start, f"{_when(e)}  {e.title}") for e in events]
        rows += [
            (iso(a), f"{clock12(a)}-{clock12(b)} free") for a, b in self.free_blocks(day, events)
        ]
        return _text(*[line for _, line in sorted(rows)]) or _text("no events")

    def _task_lines(self, day: date) -> list[DebriefLine]:
        week = (day + timedelta(days=7)).isoformat()
        lines = []
        for task in [t for t in self.tasks.open() if not t.due or t.due <= week][:8]:
            due = ""
            if task.due:
                when = date.fromisoformat(task.due)
                due = " - overdue" if when < day else f" - due {when:%a}"
            lines.append(DebriefLine(text=f"[ ] {task.title}{due}", task_id=task.id))
        return lines or _text("no open tasks due this week")

    def _pending_lines(self) -> list[DebriefLine]:
        rows = self.db.all("SELECT * FROM facts WHERE status = 'pending' ORDER BY created_at")
        if not rows:
            return _text("nothing to confirm")
        return _text(f"{len(rows)} extracted facts to confirm") + [
            DebriefLine(card=self._card(f"fact:{r['id']}", "fact", r["text"], r["kind"], "open"))
            for r in rows
        ]

    def _issue_lines(self, day: date) -> list[DebriefLine]:
        night = (day - timedelta(days=1)).isoformat()
        issues = []
        for row in self.db.all(
            "SELECT job, status, detail FROM night_runs WHERE night >= ? ORDER BY id", (night,)
        ):
            detail = json.loads(row["detail"])
            if row["status"] not in ("ok", "running"):
                issues.append(f"{row['job']} {row['status']}: {detail.get('reason', '')}")
            if row["job"] == "self_check":
                issues += detail.get("errors", [])[:3]
                issues += [f"sync conflict {n}" for n in detail.get("sync_conflicts", [])[:3]]
                issues += [f"broken link {n}" for n in detail.get("broken_links", [])[:3]]
        if self.health.error:
            issues.append(self.health.error)
        queued = self.db.one("SELECT COUNT(*) AS n FROM alerts WHERE delivered_at IS NULL")
        if queued and queued["n"]:
            issues.append(f"{queued['n']} alerts held while sleeping")
        return _text(*dict.fromkeys(issues)) or _text("none")

    def _ahead(self, day: date) -> date:
        """Asked before 05:00, the day in front is the calendar date, not the logging day."""
        now = self.clock.now()
        return now.date() if day == logging_day(now) else day

    async def morning(self, day: date) -> list[DebriefSection]:
        await self._suggest_blocks(day)
        parts = [
            ("sleep", "SLEEP", self._sleep_lines(day)),
            ("overnight", "OVERNIGHT", self._overnight_lines(day)),
            ("ideas", "IDEAS", self._cards("idea", day) or _text("none")),
            ("suggested", "SUGGESTED", self._cards("suggestion", day) or _text("none")),
            ("today", "TODAY", await self._today_lines(self._ahead(day))),
            ("tasks", "TASKS", self._task_lines(day)),
            ("money", "MONEY", await self._money_lines()),
            ("pending", "PENDING", self._pending_lines()),
            ("issues", "ISSUES", self._issue_lines(day)),
        ]
        return [DebriefSection(id=i, label=label, lines=lines) for i, label, lines in parts]

    # ── night ─────────────────────────────────────────────────────────────────

    async def night(self, day: date) -> list[DebriefSection]:
        done = self.tasks.done_on(day)
        tomorrow = day + timedelta(days=1)
        events, problem = await self._day_events(tomorrow)
        calendar = (
            _text(problem)
            if problem
            else _text(*[f"{_when(e)}  {e.title}" for e in events]) or _text("no events")
        )
        try:
            weather = _text((await self.weather.current()).tomorrow)
        except (Unconfigured, SourceError) as error:
            weather = _text(f"weather unavailable: {error}")
        record = next((d for d in self.health.days(7) if d.day == day.isoformat()), None)
        if record is None:
            record = next(iter(reversed(self.health.days(7))), None)
        wellness = "no wellness data"
        if record:
            values = [
                ("sleep", hm(record.sleep_minutes) if record.sleep_minutes is not None else None),
                ("readiness", record.readiness),
                ("stress", record.stress),
                ("body battery", record.body_battery),
                ("resting HR", record.resting_hr),
            ]
            shown = [f"{k} {v}" for k, v in values if v is not None]
            wellness = "  ".join(shown) or wellness
        parts = [
            (
                "done",
                "DONE",
                [DebriefLine(text=f"[x] {t.title}", task_id=t.id) for t in done]
                or _text("nothing marked done"),
            ),
            ("tasks", "PENDING", self._task_lines(day)),
            ("tomorrow", "TOMORROW", calendar),
            ("weather", "WEATHER", weather),
            ("wellness", "WELLNESS", _text(wellness)),
        ]
        return [DebriefSection(id=i, label=label, lines=lines) for i, label, lines in parts]

    # ── entry points ──────────────────────────────────────────────────────────

    def stored(self, day: date, mode: str) -> Debrief | None:
        row = self.db.one(
            "SELECT body FROM debriefs WHERE day = ? AND mode = ?", (day.isoformat(), mode)
        )
        return self._refresh(Debrief(**json.loads(row["body"]))) if row else None

    def _refresh(self, debrief: Debrief) -> Debrief:
        """A stored debrief shows each card as it stands now."""
        for section in debrief.sections:
            for line in section.lines:
                card = line.card
                if not card or card.kind not in ("idea", "suggestion", "fact"):
                    continue
                if card.kind == "fact":
                    row = self.db.one(
                        "SELECT status FROM facts WHERE id = ?", (card.id.removeprefix("fact:"),)
                    )
                    status = {"filed": "approved", "dismissed": "dismissed"}.get(
                        row["status"] if row else "", "open"
                    )
                else:
                    row = self.db.one("SELECT status FROM cards WHERE id = ?", (card.id,))
                    status = row["status"] if row else card.status
                line.card = self._card(card.id, card.kind, card.title, card.detail, status)
        return debrief

    async def generate(self, mode: str, day: date | None = None, *, fresh: bool = False) -> Debrief:
        today = logging_day(self.clock.now())
        day = day or today
        existing = self.stored(day, mode)
        if day != today:
            if existing:
                return existing
            raise KeyError(day.isoformat())
        if mode == "morning" and existing and not fresh:
            age = self.clock.now() - parse_iso(existing.generated_at)
            if age <= REUSE:
                return existing.model_copy(update={"reused": True})
        sections = await (self.morning(day) if mode == "morning" else self.night(day))
        debrief = Debrief(
            day=day.isoformat(),
            mode=mode,  # type: ignore[arg-type]
            generated_at=iso(self.clock.now()),
            sections=sections,
        )
        self.db.run(
            "INSERT INTO debriefs (day, mode, generated_at, body) VALUES (?,?,?,?) "
            "ON CONFLICT(day, mode) DO UPDATE SET generated_at = excluded.generated_at, "
            "body = excluded.body",
            (debrief.day, mode, debrief.generated_at, debrief.model_dump_json()),
        )
        try:
            export(debrief, self.vault)
        except OSError as error:
            log.warning("vault export failed: %s", type(error).__name__)
        return debrief

    def opened(self, mode: str, day: date) -> None:
        self.db.run(
            "UPDATE debriefs SET opened_at = ? WHERE day = ? AND mode = ?",
            (iso(self.clock.now()), day.isoformat(), mode),
        )
        if mode == "morning" and day == logging_day(self.clock.now()):
            self.sleep.morning_opened()

    def index(self) -> DebriefIndex:
        rows = self.db.all("SELECT DISTINCT day FROM debriefs ORDER BY day DESC LIMIT 120")
        return DebriefIndex(
            default_mode=default_debrief_mode(self.clock.now()),  # type: ignore[arg-type]
            today=logging_day(self.clock.now()).isoformat(),
            days=[r["day"] for r in rows],
        )

    def wake_time(self) -> time:
        configured = self.db.get("sleep.wake_alarm")
        if configured:
            try:
                return time.fromisoformat(configured)
            except ValueError:
                log.warning("stored wake alarm is unreadable")
        return self.sleep.prior().wake

    async def prewarm(self) -> bool:
        """About ten minutes before the wake alarm, once."""
        now = self.clock.now()
        alarm = datetime.combine(now.date(), self.wake_time(), self.clock.tz)
        if not alarm - PREWARM <= now < alarm:
            return False
        marker = f"debrief.prewarm.{now.date().isoformat()}"
        if self.db.get(marker):
            return False
        self.db.put(marker, iso(now))
        await self.generate("morning", fresh=True)
        return True
