"""The local task list (brain dumps file into it)."""

from __future__ import annotations

import secrets
from datetime import date

from .clock import Clock, iso, logging_day, parse_iso
from .db import Database
from .schemas import TaskItem, TasksData


class TaskStore:
    def __init__(self, db: Database, clock: Clock) -> None:
        self.db = db
        self.clock = clock

    def add(
        self,
        title: str,
        due: str | None,
        category: str = "",
        source: str = "manual",
        project: str = "",
    ) -> str:
        task_id = "t-" + secrets.token_hex(6)
        self.db.run(
            "INSERT INTO tasks (id, title, due, category, source, project, created_at) "
            "VALUES (?,?,?,?,?,?,?)",
            (task_id, title, due, category, source, project, iso(self.clock.now())),
        )
        return task_id

    def toggle(self, task_id: str) -> bool:
        row = self.db.one("SELECT done_at FROM tasks WHERE id = ?", (task_id,))
        if not row:
            return False
        self.db.run(
            "UPDATE tasks SET done_at = ? WHERE id = ?",
            (None if row["done_at"] else iso(self.clock.now()), task_id),
        )
        return True

    def update(self, task_id: str, title: str, due: str | None, project: str | None = None) -> bool:
        """``project`` is left as it is when None."""
        return bool(
            self.db.change(
                "UPDATE tasks SET title = ?, due = ?, project = coalesce(?, project) WHERE id = ?",
                (title, due, project, task_id),
            )
        )

    def get(self, task_id: str) -> TaskItem | None:
        row = self.db.one("SELECT * FROM tasks WHERE id = ?", (task_id,))
        return self._item(row) if row else None

    def delete(self, task_id: str) -> bool:
        return bool(self.db.change("DELETE FROM tasks WHERE id = ?", (task_id,)))

    @staticmethod
    def _item(row: dict) -> TaskItem:
        return TaskItem(
            id=row["id"],
            title=row["title"],
            due=row["due"],
            category=row["category"],
            done=bool(row["done_at"]),
            project=row["project"],
        )

    def open(self) -> list[TaskItem]:
        rows = self.db.all(
            "SELECT * FROM tasks WHERE done_at IS NULL ORDER BY due IS NULL, due, created_at"
        )
        return [self._item(r) for r in rows]

    def done_on(self, day: date) -> list[TaskItem]:
        rows = self.db.all(
            "SELECT * FROM tasks WHERE done_at IS NOT NULL ORDER BY done_at DESC LIMIT 200"
        )
        return [
            self._item(r)
            for r in rows
            if logging_day(self.clock.local(parse_iso(r["done_at"]))) == day
        ]

    def data(self) -> TasksData:
        return TasksData(open=self.open(), done_today=self.done_on(logging_day(self.clock.now())))
