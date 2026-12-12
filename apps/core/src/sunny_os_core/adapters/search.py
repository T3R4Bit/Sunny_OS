"""Web search for night research, through the owner's own SearXNG.

Search only proposes addresses. What is fetched is still decided by the research allowlist
and its cap (``night/research.py``).
"""

from __future__ import annotations

import abc
import json

import httpx

from ..network import address, host_scope
from . import SourceError, Unconfigured

REPLY_LIMIT = 1_000_000


class Search(abc.ABC):
    mode = "real"
    #: Shown while it is not configured.
    missing = "Set SUNNY_OS_SEARCH_URL"

    @abc.abstractmethod
    async def check(self) -> None:
        """Reads only."""

    @abc.abstractmethod
    async def find(self, query: str) -> list[str]:
        """Result addresses, best first."""


class UnconfiguredSearch(Search):
    mode = "unconfigured"

    def __init__(self, missing: str = Search.missing) -> None:
        self.missing = missing

    async def check(self) -> None:
        raise Unconfigured(self.missing)

    async def find(self, query: str) -> list[str]:
        raise Unconfigured(self.missing)


class FixtureSearch(Search):
    mode = "fixture"

    async def check(self) -> None:
        return None

    async def find(self, query: str) -> list[str]:
        return ["https://example.org/found", "https://elsewhere.test/not-allowed"]


class SearxSearch(Search):
    """SearXNG's JSON search. Its settings must list ``json`` under ``search.formats``."""

    def __init__(self, url: str, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.url = url.rstrip("/")
        self.transport = transport

    async def _get(self, path: str, **params: str) -> bytes:
        try:
            async with httpx.AsyncClient(
                timeout=20, trust_env=False, transport=self.transport
            ) as http:
                response = await http.get(f"{self.url}{path}", params=params)
        except httpx.HTTPError as error:
            raise SourceError(f"Search did not answer ({type(error).__name__})") from error
        if response.status_code != 200:
            raise SourceError(f"Search answered {response.status_code}")
        if len(response.content) > REPLY_LIMIT:
            raise SourceError("Search sent too much")
        return response.content

    async def check(self) -> None:
        # Not a search: a check must not send anything to the search engines.
        await self._get("/healthz")

    async def find(self, query: str) -> list[str]:
        body = await self._get("/search", q=query, format="json")
        try:
            results = json.loads(body)["results"]
            return [r["url"] for r in results if isinstance(r.get("url"), str)]
        except (ValueError, KeyError, TypeError, AttributeError) as error:
            raise SourceError("Search sent no results list") from error


def build_search(url: str) -> Search:
    if not url:
        return UnconfiguredSearch()
    found = address(url)
    if not found:
        return UnconfiguredSearch("SUNNY_OS_SEARCH_URL must be an http or https address")
    if host_scope(found[0]) == "internet":
        return UnconfiguredSearch(
            "SUNNY_OS_SEARCH_URL must be on this machine, the local network or the tailnet"
        )
    return SearxSearch(url)
