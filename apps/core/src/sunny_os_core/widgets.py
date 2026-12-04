"""Core polls each source and pushes deltas. A failing source keeps its last value."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel

from .adapters import SourceError, Unconfigured
from .bus import EventBus
from .clock import Clock, iso, parse_iso
from .db import Database
from .hermes import HermesUnavailable
from .schemas import WidgetState

log = logging.getLogger(__name__)
FETCH_TIMEOUT = 25


@dataclass
class Source:
    key: str
    every: float
    fetch: Callable[[], Awaitable[BaseModel]]
    scope: str = "read"
    #: Whether the Pi screen shows it. What it does not show, it is not sent.
    kiosk: bool = True


class WidgetHub:
    def __init__(self, db: Database, clock: Clock, bus: EventBus, sources: list[Source]) -> None:
        self.db = db
        self.clock = clock
        self.bus = bus
        self.sources = {s.key: s for s in sources}
        self._due: dict[str, float] = {}
        self._running: set[str] = set()
        self.states: dict[str, WidgetState] = {}
        for key in self.sources:
            saved = db.get(f"widget.{key}")
            self.states[key] = (
                WidgetState(**saved) if saved else WidgetState(key=key, status="stale")
            )

    def visible(self, scopes: frozenset[str]) -> dict[str, WidgetState]:
        screen = "kiosk" in scopes
        return {
            k: self.states[k]
            for k, s in self.sources.items()
            if s.scope in scopes and (s.kiosk or not screen)
        }

    async def refresh(self, key: str) -> WidgetState:
        source = self.sources[key]
        previous = self.states[key]
        if key in self._running:
            return previous
        self._running.add(key)
        try:
            data = await asyncio.wait_for(source.fetch(), FETCH_TIMEOUT)
            state = WidgetState(
                key=key,
                status="ok",
                updated_at=iso(self.clock.now()),
                data=data.model_dump(mode="json"),
            )
        except Unconfigured as error:
            state = WidgetState(key=key, status="unconfigured", error=str(error))
        except (SourceError, HermesUnavailable, TimeoutError) as error:
            state = previous.model_copy(
                update={"status": "error", "error": str(error) or "timed out"}
            )
        except Exception as error:
            log.exception("widget %s failed", key)
            state = previous.model_copy(update={"status": "error", "error": type(error).__name__})
        finally:
            self._running.discard(key)
        self.states[key] = state
        self.db.put(f"widget.{key}", state.model_dump(mode="json"))
        self.bus.publish(
            "widget", state.model_dump(mode="json"), scope=source.scope, kiosk=source.kiosk
        )
        return state

    async def poll_due(self, now: float) -> None:
        due = [k for k, s in self.sources.items() if now >= self._due.get(k, 0)]
        for key in due:
            self._due[key] = now + self.sources[key].every
        await asyncio.gather(*(self.refresh(k) for k in due))

    def age_seconds(self, key: str) -> float | None:
        updated = self.states[key].updated_at
        return (self.clock.now() - parse_iso(updated)).total_seconds() if updated else None

    def raw(self, key: str) -> Any:
        return self.states[key].data
