from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta
from itertools import pairwise
from statistics import median

from ..schemas import Bar, Bill, Flag, Recurring
from .adapter import Transaction


def month_start(day: date) -> date:
    return day.replace(day=1)


def categories(rows: list[Transaction], today: date) -> list[Bar]:
    """Spend per category, this month to date against all of last month."""
    this = month_start(today)
    last = month_start(this - timedelta(days=1))
    now: dict[str, float] = defaultdict(float)
    before: dict[str, float] = defaultdict(float)
    for row in rows:
        if row.amount >= 0 or row.category in ("income", "transfer"):
            continue
        if row.date >= this:
            now[row.category] -= row.amount
        elif row.date >= last:
            before[row.category] -= row.amount
    names = sorted(set(now) | set(before), key=lambda n: (-now[n], -before[n], n))
    return [Bar(label=n, value=round(now[n], 2), previous=round(before[n], 2)) for n in names]


def recurring(rows: list[Transaction], today: date) -> list[Recurring]:
    """Charges from one merchant at a steady amount, spaced about a month or a week apart."""
    groups: dict[str, list[Transaction]] = defaultdict(list)
    for row in rows:
        if row.amount < 0:
            groups[row.merchant].append(row)
    out = []
    for merchant, items in groups.items():
        if len(items) < 3:
            continue
        items.sort(key=lambda t: t.date)
        gaps = [(b.date - a.date).days for a, b in pairwise(items)]
        gap = median(gaps)
        amount = median(-t.amount for t in items)
        steady = all(abs(-t.amount - amount) <= max(2.0, amount * 0.15) for t in items[-3:])
        if not steady:
            continue
        if 26 <= gap <= 35:
            cadence = "monthly"
        elif 6 <= gap <= 8:
            cadence = "weekly"
        else:
            continue
        due = items[-1].date + timedelta(days=round(gap))
        if due < today - timedelta(days=int(gap)):
            continue  # stopped
        out.append(
            Recurring(
                name=merchant,
                amount=round(amount, 2),
                cadence=cadence,
                next_due=max(due, today).isoformat(),
            )
        )
    return sorted(out, key=lambda r: r.next_due)


def upcoming(items: list[Recurring], today: date, days: int = 14) -> list[Bill]:
    limit = (today + timedelta(days=days)).isoformat()
    return [
        Bill(name=r.name, due=r.next_due, amount=r.amount) for r in items if r.next_due <= limit
    ]


def flags(rows: list[Transaction], today: date, days: int = 14) -> list[Flag]:
    since = today - timedelta(days=days)
    history: dict[str, list[float]] = defaultdict(list)
    for row in rows:
        if row.amount < 0 and row.date < since:
            history[row.merchant].append(-row.amount)
    out = []
    counts: dict[tuple, int] = defaultdict(int)
    for row in rows:
        if row.amount >= 0 or row.date < since:
            continue
        spent = -row.amount
        key = (row.date, row.merchant, row.amount)
        counts[key] += 1
        reason = ""
        past = history.get(row.merchant)
        if counts[key] == 2:
            reason = "same amount charged twice in one day"
        elif past and len(past) >= 3 and spent > 3 * median(past) and spent > 25:
            reason = f"{spent / median(past):.1f}x the usual charge from this merchant"
        elif not past and spent > 200:
            reason = "large charge from a new merchant"
        if reason:
            out.append(
                Flag(
                    id=f"{row.date.isoformat()}-{row.merchant}-{spent:.2f}",
                    date=row.date.isoformat(),
                    merchant=row.merchant,
                    amount=round(spent, 2),
                    reason=reason,
                )
            )
    return out
