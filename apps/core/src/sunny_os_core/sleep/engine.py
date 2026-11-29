"""The state machine. Pure: it knows a clock, a time prior and the signals it is given.

Follows Sunny V2 Part 12 (as summarised in docs/SPEC.md section 4) and adds signal fusion.
Manual input always wins.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta
from typing import Any

from ..clock import Clock
from .prior import TimePrior

AWAKE, SLEEPING, CANT_SLEEP, WAKING = "awake", "sleeping", "cant_sleep", "waking"

# Weights
FOCUS = 0.60
DESKTOPS_AWAY = 0.35
QUIET = 0.15
PRIOR_IN = 0.20
PRIOR_OUT = -0.50  # large enough that focus + locked + quiet cannot sleep a daytime nap
RECENT_ACTIVITY = -0.50
DESKTOP_IN_USE = -0.25
PI_TOUCH = -0.10

ENTER = 0.70
LEAVE = 0.45
CONFIRM = timedelta(minutes=10)
DWELL = timedelta(minutes=15)
MANUAL_HOLD = timedelta(minutes=60)
CANCEL_COOLDOWN = timedelta(minutes=45)
WAKING_LIMIT = timedelta(minutes=60)
QUIET_AFTER = timedelta(minutes=30)
RECENT = timedelta(minutes=5)
TOUCH_RECENT = timedelta(minutes=10)
SNOOZE_GUARD = timedelta(minutes=12)
ACTIVITY_GAP = timedelta(minutes=3)
CANT_SLEEP_AFTER = timedelta(minutes=5)
WAKE_FROM_HOUR, WAKE_UNTIL_HOUR = 4, 18

AWAY = {"idle", "lock", "sleep"}
PRESENT = {"active", "unlock", "resume"}


@dataclass(frozen=True)
class Transition:
    ts: datetime
    from_state: str
    to_state: str
    score: float
    reason: str
    signals: list[str] = field(default_factory=list)


@dataclass
class Pending:
    to: str
    kind: str  # auto_sleep | propose_cant_sleep
    score: float
    deadline: datetime | None = None


_TIMES = (
    "since",
    "last_activity",
    "last_touch",
    "snoozed_at",
    "hold_until",
    "cooldown_until",
    "run_start",
    "run_last",
)


class SleepEngine:
    def __init__(self, clock: Clock, prior: Callable[[], TimePrior] = TimePrior) -> None:
        self.clock = clock
        self.prior = prior
        self.state = AWAKE
        self.since: datetime = clock.now() - DWELL
        self.focus = False
        self.desktops: dict[str, bool] = {}  # device -> away
        self.last_activity: datetime | None = None
        self.last_touch: datetime | None = None
        self.snoozed_at: datetime | None = None
        self.hold_until: datetime | None = None
        self.cooldown_until: datetime | None = None
        self.run_start: datetime | None = None
        self.run_last: datetime | None = None
        self.pending: Pending | None = None

    # ── persistence ───────────────────────────────────────────────────────────

    def snapshot(self) -> dict[str, Any]:
        data: dict[str, Any] = {
            "state": self.state,
            "focus": self.focus,
            "desktops": self.desktops,
        }
        for name in _TIMES:
            value = getattr(self, name)
            data[name] = value.isoformat() if value else None
        if self.pending:
            raw = asdict(self.pending)
            raw["deadline"] = self.pending.deadline.isoformat() if self.pending.deadline else None
            data["pending"] = raw
        return data

    def restore(self, data: dict[str, Any]) -> None:
        self.state = data.get("state", AWAKE)
        self.focus = bool(data.get("focus"))
        self.desktops = dict(data.get("desktops") or {})
        for name in _TIMES:
            raw = data.get(name)
            if raw or name != "since":
                setattr(
                    self,
                    name,
                    datetime.fromisoformat(raw).astimezone(self.clock.tz) if raw else None,
                )
        pending = data.get("pending")
        if pending:
            deadline = pending.get("deadline")
            self.pending = Pending(
                pending["to"],
                pending["kind"],
                pending["score"],
                datetime.fromisoformat(deadline).astimezone(self.clock.tz) if deadline else None,
            )

    # ── scoring ───────────────────────────────────────────────────────────────

    def score(self) -> tuple[float, list[str]]:
        now = self.clock.now()
        parts: list[tuple[str, float]] = []
        if self.focus:
            parts.append(("sleep focus on", FOCUS))
        if self.desktops:
            if all(self.desktops.values()):
                parts.append(("desktops idle or locked", DESKTOPS_AWAY))
            else:
                parts.append(("desktop in use", DESKTOP_IN_USE))
        if self.last_activity is None or now - self.last_activity >= QUIET_AFTER:
            parts.append(("no activity for 30 min", QUIET))
        elif now - self.last_activity < RECENT:
            parts.append(("activity in the last 5 min", RECENT_ACTIVITY))
        if self.last_touch and now - self.last_touch < TOUCH_RECENT:
            parts.append(("display touched", PI_TOUCH))
        if self.prior().in_window(now):
            parts.append(("inside usual sleep window", PRIOR_IN))
        else:
            parts.append(("outside usual sleep window", PRIOR_OUT))
        total = round(sum(w for _, w in parts), 2)
        return total, [f"{name} ({weight:+.2f})" for name, weight in parts]

    # ── transitions ───────────────────────────────────────────────────────────

    def _move(self, to: str, reason: str, signals: list[str] | None = None) -> list[Transition]:
        if to == self.state:
            return []
        score, evidence = self.score()
        now = self.clock.now()
        change = Transition(now, self.state, to, score, reason, [*(signals or []), *evidence])
        self.state, self.since, self.pending = to, now, None
        self.run_start = self.run_last = None
        return [change]

    def _dwelled(self) -> bool:
        return self.clock.now() - self.since >= DWELL

    def _wake_target(self) -> str:
        morning = WAKE_FROM_HOUR <= self.clock.now().hour < WAKE_UNTIL_HOUR
        return WAKING if morning else AWAKE

    def manual(self, target: str, reason: str = "manual toggle") -> list[Transition]:
        now = self.clock.now()
        self.pending = None
        signal = [f"manual: {target}"]
        if target == SLEEPING:
            self.hold_until = self.cooldown_until = None
            return self._move(SLEEPING, reason, signal)
        if target == CANT_SLEEP:
            self.hold_until = now + MANUAL_HOLD
            return self._move(CANT_SLEEP, reason, signal)
        self.hold_until = now + MANUAL_HOLD
        self.focus = False
        self.last_activity = now
        if self.state == SLEEPING:
            return self._move(self._wake_target(), reason, signal)
        if self.state == CANT_SLEEP:
            return self._move(self._wake_target(), reason, signal)
        return []

    def cancel_pending(self) -> bool:
        if not self.pending:
            return False
        self.pending = None
        self.cooldown_until = self.clock.now() + CANCEL_COOLDOWN
        self.run_start = self.run_last = None
        return True

    def accept_pending(self) -> list[Transition]:
        if not self.pending:
            return []
        return self.manual(self.pending.to, "proposal accepted")

    def morning_opened(self) -> list[Transition]:
        if self.state == WAKING:
            return self._move(AWAKE, "morning debrief opened")
        return []

    def _activity(self, now: datetime) -> None:
        self.last_activity = now
        if self.run_last is None or now - self.run_last > ACTIVITY_GAP:
            self.run_start = now
        self.run_last = now

    def ingest(self, kind: str, value: str, device: str = "") -> list[Transition]:
        now = self.clock.now()
        wake_reason: str | None = None
        if kind == "manual":
            return self.manual(value)
        if kind == "sleep_focus":
            self.focus = value == "on"
            if value == "off":
                guarded = self.snoozed_at and now - self.snoozed_at < SNOOZE_GUARD
                if not guarded:
                    wake_reason = "sleep focus turned off"
        elif kind == "alarm":
            if value == "snoozed":
                self.snoozed_at = now
            elif value == "stopped":
                self.snoozed_at = None
                wake_reason = "wake alarm stopped"
        elif kind == "desktop":
            if value in AWAY:
                self.desktops[device] = True
            elif value in PRESENT:
                self.desktops[device] = False
                self._activity(now)
        elif kind == "activity":
            self._activity(now)
        elif kind == "pi_touch":
            self.last_touch = now

        if wake_reason and WAKE_FROM_HOUR <= now.hour < WAKE_UNTIL_HOUR:
            self.focus = False
            if self.pending and self.pending.kind == "auto_sleep":
                self.pending = None
            if self.state in (SLEEPING, CANT_SLEEP) and self._dwelled():
                return self._move(WAKING, wake_reason, [f"{kind}: {value}"])
        return self.tick([f"{kind}: {value}"])

    def tick(self, signals: list[str] | None = None) -> list[Transition]:
        now = self.clock.now()
        if self.state == WAKING:
            if now - self.since >= WAKING_LIMIT:
                return self._move(AWAKE, "60 minutes after waking", signals)
            return []
        if self.state == SLEEPING:
            self._check_cant_sleep(now)
            return []

        score, _ = self.score()
        if self.pending and self.pending.kind == "auto_sleep":
            if score < LEAVE:
                self.pending = None
            elif self.pending.deadline and now >= self.pending.deadline:
                return self._move(SLEEPING, "score held through the confirm window", signals)
            return []
        blocked = any(t and now < t for t in (self.hold_until, self.cooldown_until))
        if score >= ENTER and self._dwelled() and not blocked:
            self.pending = Pending(SLEEPING, "auto_sleep", score, now + CONFIRM)
        return []

    def _check_cant_sleep(self, now: datetime) -> None:
        in_hours = now.hour < 5
        running = (
            self.run_start is not None
            and self.run_last is not None
            and now - self.run_last <= ACTIVITY_GAP
            and self.run_last - self.run_start > CANT_SLEEP_AFTER
        )
        cooling = self.cooldown_until and now < self.cooldown_until
        if in_hours and running and not cooling and not self.pending:
            self.pending = Pending(CANT_SLEEP, "propose_cant_sleep", self.score()[0])
