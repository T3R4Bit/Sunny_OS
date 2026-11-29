"""In-process event bus feeding the one WebSocket each client holds."""

from __future__ import annotations

import asyncio
import itertools
from dataclasses import dataclass, field
from typing import Any


@dataclass(eq=False)
class Subscriber:
    scopes: frozenset[str]
    queue: asyncio.Queue[dict[str, Any]] = field(default_factory=lambda: asyncio.Queue(500))
    #: Chat sessions this client is currently showing; chat frames go only to these.
    chats: set[str] = field(default_factory=set)
    dropped: bool = False


class EventBus:
    def __init__(self) -> None:
        self._subscribers: set[Subscriber] = set()
        self._seq = itertools.count(1)

    def subscribe(self, scopes: frozenset[str]) -> Subscriber:
        subscriber = Subscriber(scopes)
        self._subscribers.add(subscriber)
        return subscriber

    def unsubscribe(self, subscriber: Subscriber) -> None:
        self._subscribers.discard(subscriber)

    def envelope(self, kind: str, data: Any) -> dict[str, Any]:
        return {"type": kind, "seq": next(self._seq), "data": data}

    def publish(
        self,
        kind: str,
        data: Any,
        *,
        scope: str = "read",
        chat: str | None = None,
        kiosk: bool = True,
    ) -> None:
        """``kiosk=False`` keeps a frame away from kiosk devices."""
        message = self.envelope(kind, data)
        for subscriber in list(self._subscribers):
            if scope not in subscriber.scopes or (not kiosk and "kiosk" in subscriber.scopes):
                continue
            if chat is not None and chat not in subscriber.chats:
                continue
            try:
                subscriber.queue.put_nowait(message)
            except asyncio.QueueFull:
                # A client this far behind reconnects and takes a fresh snapshot.
                subscriber.dropped = True
                self.unsubscribe(subscriber)

    @property
    def count(self) -> int:
        return len(self._subscribers)
