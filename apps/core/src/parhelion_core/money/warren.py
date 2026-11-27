"""Warren trading bot figures, read-only.

Warren's own API is not known yet. This reads one JSON document in the shape of ``WarrenData``
(see docs/BLOCKERS.md) with a single GET.
"""

from __future__ import annotations

import abc

import httpx
from pydantic import ValidationError

from ..adapters import SourceError, Unconfigured
from ..clock import Clock, iso
from ..schemas import WarrenData, WarrenPosition


class WarrenAdapter(abc.ABC):
    mode = "real"

    @abc.abstractmethod
    async def snapshot(self) -> WarrenData: ...


class UnconfiguredWarren(WarrenAdapter):
    mode = "unconfigured"

    async def snapshot(self) -> WarrenData:
        raise Unconfigured("Set PARHELION_WARREN_URL")


class HttpWarren(WarrenAdapter):
    def __init__(self, url: str, token: str, http: httpx.AsyncClient | None = None) -> None:
        self.url = url
        self.headers = {"Authorization": f"Bearer {token}"} if token else {}
        self.http = http

    async def snapshot(self) -> WarrenData:
        try:
            client = self.http or httpx.AsyncClient(timeout=10)
            try:
                response = await client.get(self.url, headers=self.headers)
                response.raise_for_status()
                return WarrenData.model_validate(response.json())
            finally:
                if self.http is None:
                    await client.aclose()
        except (httpx.HTTPError, ValueError, ValidationError) as error:
            raise SourceError(f"Warren fetch failed: {type(error).__name__}") from None


class FixtureWarren(WarrenAdapter):
    mode = "fixture"

    def __init__(self, clock: Clock) -> None:
        self.clock = clock

    async def snapshot(self) -> WarrenData:
        ordinal = self.clock.now().date().toordinal()
        curve = [
            round(5000 + 6.5 * i + 90 * ((ordinal - 30 + i) * 37 % 11 - 5) / 5, 2)
            for i in range(30)
        ]
        return WarrenData(
            as_of=iso(self.clock.now()),
            day_pnl=round(curve[-1] - curve[-2], 2),
            total_pnl=round(curve[-1] - 5000, 2),
            equity=curve[-1],
            curve=curve,
            positions=[
                WarrenPosition(symbol="SPY", quantity=4, market_value=2391.2, unrealized_pnl=44.1),
                WarrenPosition(symbol="IWM", quantity=6, market_value=1402.5, unrealized_pnl=-18.7),
            ],
        )
