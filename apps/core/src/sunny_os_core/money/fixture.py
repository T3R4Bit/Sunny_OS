"""Invented accounts and transactions for demos."""

from __future__ import annotations

from datetime import date, timedelta

from ..clock import Clock
from ..schemas import Account, Holding
from .adapter import MoneyAdapter, Transaction

MONTHLY = (
    (1, "Maple Court Apartments", "housing", -940.00),
    (4, "City Utilities", "utilities", -86.40),
    (9, "Fiber Internet", "utilities", -55.00),
    (12, "Streamline Music", "subscriptions", -11.99),
    (18, "Cloud Backup", "subscriptions", -7.00),
    (24, "Phone Plan", "utilities", -40.00),
    (29, "Gym Membership", "health", -32.00),
)


class FixtureMoney(MoneyAdapter):
    mode = "fixture"
    source = "fixture"

    def __init__(self, clock: Clock) -> None:
        self.clock = clock

    async def accounts(self) -> list[Account]:
        today = self.clock.now().date().isoformat()
        return [
            Account(id="chk", name="Checking", kind="checking", balance=2418.22, as_of=today),
            Account(id="sav", name="Savings", kind="savings", balance=6120.00, as_of=today),
            Account(id="card", name="Credit card", kind="credit", balance=-412.76, as_of=today),
            Account(id="brk", name="Brokerage", kind="investment", balance=8933.10, as_of=today),
        ]

    async def transactions(self, since: date) -> list[Transaction]:
        today = self.clock.now().date()
        out: list[Transaction] = []
        day = max(since, today - timedelta(days=150))
        while day <= today:
            seed = day.toordinal()
            for due, merchant, category, amount in MONTHLY:
                if day.day == due:
                    out.append(Transaction(day, "chk", merchant, category, amount))
            out.append(
                Transaction(day, "card", "Corner Market", "groceries", -(9 + seed * 7 % 31 + 0.45))
            )
            if seed % 3 == 0:
                out.append(
                    Transaction(day, "card", "Noodle Bar", "dining", -(11 + seed % 14 + 0.2))
                )
            if seed % 5 == 0:
                out.append(Transaction(day, "card", "Fuel Stop", "transport", -(28 + seed % 19)))
            if seed % 14 == 0:
                out.append(Transaction(day, "chk", "Campus Payroll", "income", 910.00))
            day += timedelta(days=1)
        # One charge far outside the usual range, so the flag has something to show.
        odd = today - timedelta(days=2)
        if odd >= since:
            out.append(Transaction(odd, "card", "Noodle Bar", "dining", -142.80))
        return sorted(out, key=lambda t: t.date)

    async def holdings(self) -> list[Holding]:
        return [
            Holding(
                symbol="VTI", name="Total market ETF", quantity=18, value=5410.4, cost_basis=4620
            ),
            Holding(
                symbol="VXUS", name="International ETF", quantity=31, value=2104.9, cost_basis=1980
            ),
            Holding(symbol="CASH", name="Sweep", quantity=1417.8, value=1417.8),
        ]
