"""Check-in framework (port of Sunny V1 ``checkin.py``): one tap per answer.

An answer's row is the only record that a question was answered. An unanswered question is a
missing row, never a default. Adding a question costs one entry here.
"""

from __future__ import annotations

from datetime import date

from ..clock import Clock, iso, logging_day
from ..db import Database
from ..schemas import CheckinData, Question

QUESTIONS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("migraine", "Migraine today", ("yes", "no")),
    ("sleep_quality", "Sleep quality", ("poor", "fair", "good", "great")),
    ("mood", "Mood", ("low", "flat", "okay", "good")),
    ("soreness", "Soreness", ("none", "mild", "moderate", "heavy")),
)


class Checkins:
    def __init__(self, db: Database, clock: Clock) -> None:
        self.db = db
        self.clock = clock

    def data(self, day: date | None = None) -> CheckinData:
        day = day or logging_day(self.clock.now())
        answers = {
            r["question_id"]: r["value"]
            for r in self.db.all(
                "SELECT question_id, value FROM checkins WHERE day = ?", (day.isoformat(),)
            )
        }
        return CheckinData(
            day=day.isoformat(),
            questions=[
                Question(id=q, prompt=p, options=list(o), answer=answers.get(q))
                for q, p, o in QUESTIONS
            ],
        )

    def answer(self, question_id: str, value: str) -> CheckinData:
        options = next((o for q, _, o in QUESTIONS if q == question_id), None)
        if options is None:
            raise KeyError(question_id)
        if value not in options:
            raise ValueError(f"{value} is not an option for {question_id}")
        now = self.clock.now()
        self.db.run(
            "INSERT INTO checkins (day, question_id, value, ts) VALUES (?,?,?,?) "
            "ON CONFLICT(day, question_id) DO UPDATE SET value = excluded.value, ts = excluded.ts",
            (logging_day(now).isoformat(), question_id, value, iso(now)),
        )
        return self.data()

    def clear(self, question_id: str) -> CheckinData:
        self.db.run(
            "DELETE FROM checkins WHERE day = ? AND question_id = ?",
            (logging_day(self.clock.now()).isoformat(), question_id),
        )
        return self.data()
