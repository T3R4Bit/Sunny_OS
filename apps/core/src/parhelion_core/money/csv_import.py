"""Reads exported CSV files from a directory.

``accounts.csv``      name, kind, balance, as_of
``transactions*.csv`` date, account, merchant, category, amount   (negative is money out)
``holdings.csv``      symbol, name, quantity, value, cost_basis
"""

from __future__ import annotations

import csv
from datetime import date, datetime
from pathlib import Path

from ..adapters import SourceError
from ..schemas import Account, Holding
from .adapter import MoneyAdapter, Transaction

ALIASES = {
    "date": ("date", "posted", "posted date", "transaction date"),
    "account": ("account", "account name"),
    "merchant": ("merchant", "payee", "description", "name"),
    "category": ("category",),
    "amount": ("amount",),
}


def _number(value: str) -> float:
    cleaned = value.strip().replace("$", "").replace(",", "")
    if cleaned.startswith("(") and cleaned.endswith(")"):
        cleaned = "-" + cleaned[1:-1]
    return float(cleaned)


def _date(value: str) -> date:
    value = value.strip()
    for pattern in ("%Y-%m-%d", "%m/%d/%Y", "%m/%d/%y"):
        try:
            return datetime.strptime(value, pattern).date()
        except ValueError:
            continue
    raise ValueError(f"unreadable date: {value}")


def _read(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8-sig") as handle:
        return [
            {(k or "").strip().lower(): (v or "").strip() for k, v in row.items()}
            for row in csv.DictReader(handle)
        ]


def _field(row: dict[str, str], key: str) -> str:
    for alias in ALIASES.get(key, (key,)):
        if row.get(alias):
            return row[alias]
    return ""


class CsvMoney(MoneyAdapter):
    source = "csv"

    def __init__(self, directory: str) -> None:
        self.directory = Path(directory)

    def _files(self, pattern: str) -> list[Path]:
        if not self.directory.is_dir():
            raise SourceError("money CSV directory not found")
        return sorted(self.directory.glob(pattern))

    async def accounts(self) -> list[Account]:
        try:
            return [
                Account(
                    id=row["name"],
                    name=row["name"],
                    kind=row.get("kind") or "account",
                    balance=_number(row["balance"]),
                    as_of=_date(row["as_of"]).isoformat(),
                )
                for path in self._files("accounts*.csv")
                for row in _read(path)
            ]
        except (KeyError, ValueError) as error:
            raise SourceError(f"accounts.csv: {type(error).__name__}") from None

    async def transactions(self, since: date) -> list[Transaction]:
        found: dict[tuple, Transaction] = {}
        for path in self._files("transactions*.csv"):
            seen: dict[tuple, int] = {}
            for line, row in enumerate(_read(path), start=2):
                try:
                    item = Transaction(
                        _date(_field(row, "date")),
                        _field(row, "account") or "default",
                        _field(row, "merchant") or "unknown",
                        _field(row, "category") or "uncategorized",
                        _number(_field(row, "amount")),
                    )
                except ValueError:
                    raise SourceError(f"{path.name} line {line} is unreadable") from None
                # Overlapping exports repeat rows; repeats inside one file are real.
                key = (item.date, item.account, item.merchant, item.amount)
                seen[key] = seen.get(key, 0) + 1
                found[(*key, seen[key])] = item
        return sorted((t for t in found.values() if t.date >= since), key=lambda t: t.date)

    async def holdings(self) -> list[Holding]:
        try:
            return [
                Holding(
                    symbol=row["symbol"],
                    name=row.get("name") or row["symbol"],
                    quantity=_number(row["quantity"]),
                    value=_number(row["value"]),
                    cost_basis=_number(row["cost_basis"]) if row.get("cost_basis") else None,
                )
                for path in self._files("holdings*.csv")
                for row in _read(path)
            ]
        except (KeyError, ValueError) as error:
            raise SourceError(f"holdings.csv: {type(error).__name__}") from None
