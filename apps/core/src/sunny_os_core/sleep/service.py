"""Persists the engine: signals, the audit log, sleep sessions, queued alerts."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from datetime import date, datetime, timedelta

from ..bus import EventBus
from ..clock import Clock, iso, logging_day, parse_iso
from ..db import Database
from ..schemas import AlertData, PendingChange, SleepLog, SleepState, TransitionRow
from .engine import AWAKE, CANT_SLEEP, SLEEPING, WAKING, SleepEngine, Transition
from .prior import TimePrior

STATE_KEY = "sleep.engine"

# "I'm up for lunch" is not a wake-up.
_UP = r"(awake|up(?! (to|for|on)\b))"

PHRASES: list[tuple[re.Pattern[str], str, str | None]] = [
    (re.compile(r"\b(can'?t|cannot) sleep\b", re.I), CANT_SLEEP, None),
    (re.compile(r"\b(good ?night|nighty night)\b", re.I), SLEEPING, "night"),
    (re.compile(r"\b(going|off|heading) to (bed|sleep)\b", re.I), SLEEPING, None),
    (re.compile(r"\b(good ?morning)\b", re.I), AWAKE, "morning"),
    (re.compile(rf"\b(i'?m|i am) {_UP}\b", re.I), AWAKE, None),
]


#: A chat message longer than this is conversation about sleep, not a sleep command.
CHAT_PHRASE_WORDS = 6


def chat_phrase(text: str) -> str | None:
    """The state a short chat message asks for, such as "going to bed"."""
    if "?" in text or len(text.split()) > CHAT_PHRASE_WORDS:
        return None
    return parse_phrase(text)[0]


def parse_phrase(text: str) -> tuple[str | None, str | None]:
    """``(target state, debrief mode)`` named by a chat or voice phrase."""
    normalized = text.replace("’", "'")
    for pattern, state, mode in PHRASES:
        if pattern.search(normalized):
            return state, mode
    return None, None


class SleepService:
    def __init__(self, db: Database, clock: Clock, bus: EventBus) -> None:
        self.db = db
        self.clock = clock
        self.bus = bus
        self.engine = SleepEngine(clock, self.prior)
        saved = db.get(STATE_KEY)
        if saved:
            self.engine.restore(saved)
        self._listeners: list[Callable[[Transition], None]] = []
        self._published: tuple | None = None

    def on_transition(self, listener: Callable[[Transition], None]) -> None:
        self._listeners.append(listener)

    # ── reads ─────────────────────────────────────────────────────────────────

    def prior(self) -> TimePrior:
        rows = self.db.all(
            "SELECT * FROM sleep_sessions WHERE start_ts IS NOT NULL AND end_ts IS NOT NULL "
            "ORDER BY night DESC LIMIT 30"
        )
        nights = []
        for row in rows:
            start = self.clock.local(parse_iso(row["start_ts"]))
            end = self.clock.local(parse_iso(row["end_ts"]))
            if timedelta(hours=3) <= end - start <= timedelta(hours=14):
                nights.append((start, end))
        return TimePrior.learn(nights)

    def state(self) -> SleepState:
        engine = self.engine
        pending = None
        if engine.pending:
            pending = PendingChange.model_validate(
                {
                    "to": engine.pending.to,
                    "kind": engine.pending.kind,
                    "deadline": iso(engine.pending.deadline) if engine.pending.deadline else None,
                    "score": engine.pending.score,
                }
            )
        queued = self.db.one("SELECT COUNT(*) AS n FROM alerts WHERE delivered_at IS NULL")
        return SleepState.model_validate(
            {
                "state": engine.state,
                "since": iso(engine.since),
                "logging_day": logging_day(self.clock.now()).isoformat(),
                "score": engine.score()[0],
                "pending": pending,
                "dim": engine.state == CANT_SLEEP,
                "queued_alerts": queued["n"] if queued else 0,
            }
        )

    def session(self, night: date) -> dict | None:
        return self.db.one("SELECT * FROM sleep_sessions WHERE night = ?", (night.isoformat(),))

    def log(self, limit: int = 100) -> SleepLog:
        rows = self.db.all("SELECT * FROM transitions ORDER BY id DESC LIMIT ?", (limit,))
        prior = self.prior()
        return SleepLog(
            transitions=[
                TransitionRow(**{**row, "signals": json.loads(row["signals"])}) for row in rows
            ],
            bedtime=prior.bedtime.strftime("%H:%M"),
            wake_time=prior.wake.strftime("%H:%M"),
            learned_from_nights=prior.nights,
        )

    # ── writes ────────────────────────────────────────────────────────────────

    def signal(self, kind: str, value: str, device_id: str = "") -> None:
        now = self.clock.now()
        self.db.run(
            "INSERT INTO signals (ts, logging_day, device_id, kind, value) VALUES (?,?,?,?,?)",
            (iso(now), logging_day(now).isoformat(), device_id, kind, value),
        )
        if kind == "alarm_set":
            self.db.put("sleep.wake_alarm", value or None)
            return
        self._apply(self.engine.ingest(kind, value, device_id))

    def toggle(self, target: str, reason: str = "manual toggle") -> None:
        self._apply(self.engine.manual(target, reason))

    def cancel_pending(self) -> bool:
        cancelled = self.engine.cancel_pending()
        self._apply([])
        return cancelled

    def accept_pending(self) -> None:
        self._apply(self.engine.accept_pending())

    def morning_opened(self) -> None:
        self._apply(self.engine.morning_opened())

    def tick(self) -> None:
        self._apply(self.engine.tick())

    def correct(self, transition_id: int, state: str, ts: str, note: str) -> bool:
        """Record what really happened. Bed and wake times feed the time prior."""
        row = self.db.one("SELECT * FROM transitions WHERE id = ?", (transition_id,))
        if not row:
            return False
        moment = self.clock.local(
            parse_iso(ts) if parse_iso(ts).tzinfo else parse_iso(ts).replace(tzinfo=self.clock.tz)
        )
        self.db.run(
            "UPDATE transitions SET corrected_state = ?, corrected_ts = ?, note = ? WHERE id = ?",
            (state, iso(moment), note, transition_id),
        )
        original = self.clock.local(parse_iso(row["ts"]))
        if row["to_state"] == SLEEPING:
            night = logging_day(original).isoformat()
            if state == SLEEPING:
                self.db.run(
                    "UPDATE sleep_sessions SET start_ts = ?, corrected = 1 WHERE night = ?",
                    (iso(moment), night),
                )
            else:  # it never was sleep
                self.db.run("DELETE FROM sleep_sessions WHERE night = ?", (night,))
        elif row["to_state"] in (WAKING, AWAKE):
            self.db.run(
                "UPDATE sleep_sessions SET end_ts = ?, corrected = 1 WHERE end_ts = ?",
                (iso(moment), row["ts"]),
            )
        return True

    def retro_correct(self, night: date, start: datetime, end: datetime) -> None:
        """Garmin sleep times correct the record only. Live state is never touched."""
        self.db.run(
            "UPDATE sleep_sessions SET garmin_start = ?, garmin_end = ? WHERE night = ?",
            (iso(start), iso(end), night.isoformat()),
        )

    @property
    def sleeping(self) -> bool:
        return self.engine.state == SLEEPING

    def alert(
        self, text: str, level: str = "alert", *, private: bool = False, source: str = ""
    ) -> None:
        """Push now, or queue while sleeping. Only an alarm the owner set shows during SLEEPING.

        ``private`` alerts carry the owner's own words and never reach a kiosk.
        ``source`` names what raised a queued alert, so that it can be withdrawn.
        """
        now = iso(self.clock.now())
        if self.sleeping and level != "alarm":
            if level == "alert":
                stored = "private" if private else level
                self.db.run(
                    "INSERT INTO alerts (ts, level, text, source) VALUES (?,?,?,?)",
                    (now, stored, text, source),
                )
            return
        self.bus.publish(
            "alert",
            AlertData.model_validate({"level": level, "text": text, "ts": now}).model_dump(),
            kiosk=not (private or level == "alarm"),
        )

    def withdraw(self, source: str) -> int:
        """Drop queued alerts not shown yet, for example a reminder already dealt with."""
        return self.db.change(
            "DELETE FROM alerts WHERE source = ? AND delivered_at IS NULL", (source,)
        )

    def _flush_alerts(self) -> None:
        for row in self.db.all("SELECT * FROM alerts WHERE delivered_at IS NULL ORDER BY id"):
            self.bus.publish(
                "alert",
                AlertData(level="alert", text=row["text"], ts=row["ts"]).model_dump(),
                kiosk=row["level"] != "private",
            )
            self.db.run(
                "UPDATE alerts SET delivered_at = ? WHERE id = ?",
                (iso(self.clock.now()), row["id"]),
            )

    def _record(self, change: Transition) -> None:
        stamp = iso(change.ts)
        self.db.run(
            "INSERT INTO transitions "
            "(ts, logging_day, from_state, to_state, score, reason, signals) "
            "VALUES (?,?,?,?,?,?,?)",
            (
                stamp,
                logging_day(change.ts).isoformat(),
                change.from_state,
                change.to_state,
                change.score,
                change.reason,
                json.dumps(change.signals),
            ),
        )
        night = logging_day(change.ts).isoformat()
        if change.to_state == SLEEPING:
            # Going back to sleep the same night extends the same session.
            self.db.run(
                "INSERT INTO sleep_sessions (night, start_ts) VALUES (?, ?) "
                "ON CONFLICT(night) DO UPDATE SET end_ts = NULL",
                (night, stamp),
            )
        elif change.to_state == WAKING or (change.to_state == AWAKE and change.ts.hour >= 4):
            self.db.run(
                "UPDATE sleep_sessions SET end_ts = ? WHERE night = "
                "(SELECT night FROM sleep_sessions WHERE end_ts IS NULL "
                "ORDER BY night DESC LIMIT 1)",
                (stamp,),
            )

    def _apply(self, changes: list[Transition]) -> None:
        for change in changes:
            self._record(change)
        self.db.put(STATE_KEY, self.engine.snapshot())
        if changes and self.engine.state != SLEEPING:
            self._flush_alerts()
        self.publish()
        for change in changes:
            for listener in self._listeners:
                listener(change)

    def publish(self) -> None:
        state = self.state()
        key = (state.state, state.pending.model_dump_json() if state.pending else None)
        if key != self._published:
            self._published = key
            self.bus.publish("sleep", state.model_dump())
