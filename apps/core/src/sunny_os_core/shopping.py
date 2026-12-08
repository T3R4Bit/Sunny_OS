"""The shopping list: one list, kept in core."""

from __future__ import annotations

import re
import secrets

from .clock import Clock, iso
from .db import Database
from .schemas import ShoppingData, ShoppingItem

NAME_LIMIT = 100
#: How many bought items stay listed.
GOT_LIMIT = 50


class ShoppingStore:
    def __init__(self, db: Database, clock: Clock) -> None:
        self.db = db
        self.clock = clock

    def add(self, text: str) -> int:
        """Adds each comma or line separated item. A name already listed is not added twice."""
        added = 0
        for part in re.split(r"[,\n]", text):
            name = " ".join(part.split())[:NAME_LIMIT]
            if not name:
                continue
            same = [
                r
                for r in self.db.all("SELECT * FROM shopping")
                if r["name"].casefold() == name.casefold()
            ]
            if any(not r["done_at"] for r in same):
                continue
            if same:
                self.db.run("UPDATE shopping SET done_at = NULL WHERE id = ?", (same[0]["id"],))
            else:
                self.db.run(
                    "INSERT INTO shopping (id, name, created_at) VALUES (?,?,?)",
                    ("s-" + secrets.token_hex(6), name, iso(self.clock.now())),
                )
            added += 1
        return added

    def toggle(self, item_id: str) -> bool:
        row = self.db.one("SELECT done_at FROM shopping WHERE id = ?", (item_id,))
        if not row:
            return False
        self.db.run(
            "UPDATE shopping SET done_at = ? WHERE id = ?",
            (None if row["done_at"] else iso(self.clock.now()), item_id),
        )
        return True

    def delete(self, item_id: str) -> bool:
        return bool(self.db.change("DELETE FROM shopping WHERE id = ?", (item_id,)))

    def clear_got(self) -> None:
        self.db.run("DELETE FROM shopping WHERE done_at IS NOT NULL")

    def data(self) -> ShoppingData:
        def items(sql: str) -> list[ShoppingItem]:
            return [
                ShoppingItem(id=r["id"], name=r["name"], done=bool(r["done_at"]))
                for r in self.db.all(sql)
            ]

        return ShoppingData(
            items=items("SELECT * FROM shopping WHERE done_at IS NULL ORDER BY created_at, rowid"),
            got=items("SELECT * FROM shopping WHERE done_at IS NOT NULL ORDER BY done_at DESC")[
                :GOT_LIMIT
            ],
        )
