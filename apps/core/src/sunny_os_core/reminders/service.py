"""Keeps alarms and reminders and fires each scheduled time exactly once.

Firing and recording the notification happen in one transaction: after a crash either both are on
disk or neither is, so nothing is lost and nothing fires twice. A time that passed while core was
stopped fires once at the next start, marked late.
"""

from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta

from ..bus import EventBus
from ..clock import Clock, clock12, iso, parse_iso, utc_iso
from ..db import Database
from ..notify.service import Notifier
from ..schemas import Reminder, ReminderList
from ..sleep.service import SleepService

LATE_AFTER = timedelta(minutes=2)
MAX_AHEAD = timedelta(days=366 * 5)
DONE_SHOWN = 20
OPEN_LIMIT = 500


class ReminderError(ValueError):
    pass


class ReminderService:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        bus: EventBus,
        sleep: SleepService,
        notifier: Notifier,
    ) -> None:
        self.db = db
        self.clock = clock
        self.bus = bus
        self.sleep = sleep
        self.notifier = notifier

    # ── reads ─────────────────────────────────────────────────────────────────

    def _item(self, row: dict) -> Reminder:
        local = {
            key: iso(self.clock.local(parse_iso(row[key]))) if row[key] else None
            for key in ("due_at", "fired_at", "done_at")
        }
        return Reminder.model_validate({**row, **local})

    def get(self, reminder_id: str) -> Reminder:
        return self._item(self._row(reminder_id))

    def _row(self, reminder_id: str) -> dict:
        row = self.db.one("SELECT * FROM reminders WHERE id = ?", (reminder_id,))
        if not row:
            raise KeyError(reminder_id)
        return row

    def lists(self) -> ReminderList:
        def rows(status: str, order: str, limit: int = OPEN_LIMIT) -> list[Reminder]:
            found = self.db.all(
                f"SELECT * FROM reminders WHERE status = ? ORDER BY {order} LIMIT ?",  # noqa: S608
                (status, limit),
            )
            return [self._item(r) for r in found]

        return ReminderList(
            timezone=str(self.clock.tz),
            ringing=rows("fired", "due_at, created_at"),
            upcoming=rows("scheduled", "due_at, created_at"),
            done=rows("done", "done_at DESC", DONE_SHOWN),
        )

    # ── writes ────────────────────────────────────────────────────────────────

    def _due(self, due: datetime) -> str:
        if due.tzinfo is None:
            raise ReminderError("the time needs a UTC offset")
        ahead = due.astimezone(UTC) - self.clock.now().astimezone(UTC)
        if ahead <= timedelta(0):
            raise ReminderError("That time has passed. Check the time again.")
        if ahead > MAX_AHEAD:
            raise ReminderError("That is more than five years ahead.")
        return utc_iso(due)

    @staticmethod
    def _title(title: str) -> str:
        cleaned = " ".join(title.split())
        if not cleaned:
            raise ReminderError("Give it a name.")
        return cleaned

    def _changed(self, reminder_id: str) -> None:
        self.bus.publish("reminders", {"id": reminder_id}, kiosk=False)

    def create(self, kind: str, title: str, due: datetime, phrase: str = "") -> Reminder:
        stamp = utc_iso(self.clock.now())
        open_now = self.db.one("SELECT COUNT(*) AS n FROM reminders WHERE status != 'done'")
        if open_now and open_now["n"] >= OPEN_LIMIT:
            raise ReminderError("Too many open reminders. Finish or delete some.")
        reminder_id = "r-" + secrets.token_hex(6)
        self.db.run(
            "INSERT INTO reminders (id, kind, title, phrase, due_at, status, created_at, "
            "updated_at) VALUES (?,?,?,?,?, 'scheduled', ?,?)",
            (reminder_id, kind, self._title(title), phrase.strip(), self._due(due), stamp, stamp),
        )
        self._changed(reminder_id)
        return self.get(reminder_id)

    def update(
        self,
        reminder_id: str,
        *,
        kind: str | None = None,
        title: str | None = None,
        due: datetime | None = None,
        phrase: str | None = None,
    ) -> Reminder:
        row = self._row(reminder_id)
        changes: dict[str, str | None] = {"updated_at": utc_iso(self.clock.now())}
        if kind is not None:
            changes["kind"] = kind
        if title is not None:
            changes["title"] = self._title(title)
        if due is not None:
            # A new time schedules it again, whether it was ringing or finished.
            changes.update(
                due_at=self._due(due),
                phrase=(phrase or "").strip(),
                status="scheduled",
                fired_at=None,
                done_at=None,
            )
        assignments = ", ".join(f"{column} = ?" for column in changes)
        with self.db.transaction():
            self.db.run(
                f"UPDATE reminders SET {assignments} WHERE id = ?",  # noqa: S608 - fixed names
                (*changes.values(), reminder_id),
            )
            # A message still waiting would describe the old version.
            altered = due is not None or any(
                changes.get(k) not in (None, row[k]) for k in ("kind", "title")
            )
            if altered:
                unsent, unshown = self._withdraw(reminder_id)
                if due is None:
                    current = {**row, **changes}
                    if unsent:
                        self._push(current, late=False)
                    if unshown:
                        self._show(current)
        self._changed(reminder_id)
        return self.get(reminder_id)

    def snooze(self, reminder_id: str, minutes: int) -> Reminder:
        """A ringing one comes back in ``minutes``; a waiting one moves that much later."""
        row = self._row(reminder_id)
        if row["status"] == "done":
            raise ReminderError("It is already done.")
        now = self.clock.now().astimezone(UTC)
        start = max(now, parse_iso(row["due_at"])) if row["status"] == "scheduled" else now
        return self.update(
            reminder_id, due=start + timedelta(minutes=minutes), phrase=f"snoozed {minutes} min"
        )

    def complete(self, reminder_id: str) -> Reminder:
        self._row(reminder_id)
        stamp = utc_iso(self.clock.now())
        with self.db.transaction():
            self.db.run(
                "UPDATE reminders SET status = 'done', done_at = ?, updated_at = ? "
                "WHERE id = ? AND status != 'done'",
                (stamp, stamp, reminder_id),
            )
            self._withdraw(reminder_id)
        self._changed(reminder_id)
        return self.get(reminder_id)

    def delete(self, reminder_id: str) -> None:
        self._row(reminder_id)
        with self.db.transaction():
            self.db.run("DELETE FROM reminders WHERE id = ?", (reminder_id,))
            self._withdraw(reminder_id)
        self._changed(reminder_id)

    # ── firing ────────────────────────────────────────────────────────────────

    @staticmethod
    def _source(reminder_id: str) -> str:
        return f"reminder:{reminder_id}"

    def _withdraw(self, reminder_id: str) -> tuple[int, int]:
        """Take back what is still waiting: unsent messages and unshown in-app alerts."""
        source = self._source(reminder_id)
        return self.notifier.cancel(source), self.sleep.withdraw(source)

    def _show(self, row: dict) -> None:
        alarm = row["kind"] == "alarm"
        due = clock12(self.clock.local(parse_iso(row["due_at"])))
        self.sleep.alert(
            f"{'Alarm' if alarm else 'Reminder'} {due}: {row['title']}",
            "alarm" if alarm else "alert",
            private=True,
            source=self._source(row["id"]),
        )

    def _push(self, row: dict, *, late: bool) -> None:
        due = self.clock.local(parse_iso(row["due_at"]))
        alarm = row["kind"] == "alarm"
        body = f"Due {clock12(due)}"
        if late:
            body = f"Late: due {due:%a %b} {due.day}, {clock12(due)}"
        # An alarm the owner set goes out while they sleep and is never held back by a limit.
        self.notifier.notify(
            "important",
            f"{'Alarm' if alarm else 'Reminder'}: {row['title']}",
            body,
            self._source(row["id"]),
            bypass_sleep=alarm,
            exempt_limit=alarm,
            priority=5 if alarm else None,
        )

    def tick(self) -> list[str]:
        """Fire everything that has come due. Returns what fired."""
        now = self.clock.now()
        rows = self.db.all(
            "SELECT * FROM reminders WHERE status = 'scheduled' AND due_at <= ? ORDER BY due_at",
            (utc_iso(now),),
        )
        fired = []
        for row in rows:
            late = now.astimezone(UTC) - parse_iso(row["due_at"]) > LATE_AFTER
            with self.db.transaction():
                claimed = self.db.change(
                    "UPDATE reminders SET status = 'fired', fired_at = ?, updated_at = ? "
                    "WHERE id = ? AND status = 'scheduled' AND due_at = ?",
                    (utc_iso(now), utc_iso(now), row["id"], row["due_at"]),
                )
                if not claimed:
                    continue
                self._push(row, late=late)
                self._show(row)
            fired.append(row["id"])
            self._changed(row["id"])
        return fired
