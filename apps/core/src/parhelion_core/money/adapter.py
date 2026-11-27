from __future__ import annotations

import abc
from dataclasses import dataclass
from datetime import date

from ..adapters import Unconfigured
from ..schemas import Account, Holding


@dataclass(frozen=True)
class Transaction:
    date: date
    account: str
    merchant: str
    category: str
    amount: float  # negative is money out


class MoneyAdapter(abc.ABC):
    """Read methods only."""

    mode = "real"
    source = "unknown"

    @abc.abstractmethod
    async def accounts(self) -> list[Account]: ...

    @abc.abstractmethod
    async def transactions(self, since: date) -> list[Transaction]: ...

    @abc.abstractmethod
    async def holdings(self) -> list[Holding]: ...


class UnconfiguredMoney(MoneyAdapter):
    mode = "unconfigured"
    source = "none"

    async def accounts(self) -> list[Account]:
        raise Unconfigured("Set PARHELION_MONEY_CSV_DIR")

    async def transactions(self, since: date) -> list[Transaction]:
        raise Unconfigured("Set PARHELION_MONEY_CSV_DIR")

    async def holdings(self) -> list[Holding]:
        raise Unconfigured("Set PARHELION_MONEY_CSV_DIR")
