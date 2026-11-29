"""The compute queue: work the owner needs now runs before work that can wait.

Every call core makes to a model or a speech server waits here for a free slot. Work is ordered by
class, then by arrival. Nothing that is running is ever interrupted. Work that has been passed over
too often gets one turn, so a steady stream of urgent work cannot starve it.

Core can only order the calls it makes itself. Chat prompts sent with ``hermes.submit`` and
Hermes's own cron and subagent work never pass through here.
"""

from __future__ import annotations

import asyncio
import contextlib
import itertools
from collections.abc import Callable, Coroutine
from dataclasses import dataclass, field
from typing import Any, Literal

from .clock import Clock, iso

#: "now": the owner is waiting. "soon": needed by a known time. "later": everything else.
Priority = Literal["now", "soon", "later"]
RANK: dict[Priority, int] = {"now": 0, "soon": 1, "later": 2}

#: After being passed over this many times, waiting work takes the next free slot.
STARVE_AFTER = 4
#: Most calls waiting in one lane. Past this a new one is refused.
MAX_WAITING = 50
#: A running call is given up after this long, so it cannot hold its slot for ever.
RUN_LIMIT = 180.0


class QueueFull(Exception):
    """The message is shown to the owner."""


class WorkTimer:
    """A time limit that stands still while its work waits for a slot.

    Use as ``async with WorkTimer(seconds) as timer``; it raises ``TimeoutError`` like
    ``asyncio.timeout``.
    """

    def __init__(self, seconds: float) -> None:
        self.seconds = seconds
        self._left: float | None = None

    async def __aenter__(self) -> WorkTimer:
        self._timeout = asyncio.timeout(self.seconds)
        await self._timeout.__aenter__()
        return self

    async def __aexit__(self, *error: Any) -> None:
        await self._timeout.__aexit__(*error)

    def pause(self) -> None:
        when = self._timeout.when()
        if when is None or self._timeout.expired():
            return
        self._left = max(0.0, when - asyncio.get_running_loop().time())
        self._timeout.reschedule(None)

    def resume(self) -> None:
        if self._left is None or self._timeout.expired():
            return
        self._timeout.reschedule(asyncio.get_running_loop().time() + self._left)
        self._left = None


@dataclass(eq=False)
class Entry:
    order: int
    priority: Priority
    #: A fixed description of the work. Never any of its text.
    kind: str
    queued_at: str
    turn: asyncio.Future[None]
    started_at: str | None = None
    passed: int = 0


@dataclass(eq=False)
class Lane:
    """One server's queue."""

    name: str
    slots: int
    waiting: list[Entry] = field(default_factory=list)
    running: list[Entry] = field(default_factory=list)


class ComputeQueue:
    def __init__(self, clock: Clock, changed: Callable[[], None] = lambda: None) -> None:
        self.clock = clock
        self.changed = changed
        self.lanes: dict[str, Lane] = {}
        self._order = itertools.count()
        self._tasks: set[asyncio.Task] = set()
        self._closed = False

    def add_lane(self, name: str, slots: int = 1) -> None:
        self.lanes.setdefault(name, Lane(name, max(1, slots)))

    async def run[T](
        self,
        lane: str,
        priority: Priority,
        kind: str,
        work: Callable[[], Coroutine[Any, Any, T]],
        timer: WorkTimer | None = None,
    ) -> T:
        """Waits for a slot, then runs ``work``.

        A caller that is cancelled while waiting leaves the queue. Once the work has started it
        runs to its end and keeps its slot, even if the caller stops waiting for the result.
        """
        queue = self.lanes[lane]
        if self._closed:
            raise QueueFull("Sunny OS is shutting down")
        if len(queue.waiting) >= MAX_WAITING:
            raise QueueFull("too much work is already waiting; try again shortly")
        entry = Entry(
            next(self._order),
            priority,
            kind,
            iso(self.clock.now()),
            asyncio.get_running_loop().create_future(),
        )
        queue.waiting.append(entry)
        self._dispatch(queue)
        try:
            if not entry.turn.done():
                self.changed()
                if timer:
                    timer.pause()
            await entry.turn
        except BaseException:
            self._leave(queue, entry)
            raise
        if timer:
            timer.resume()
        task = asyncio.create_task(asyncio.wait_for(work(), RUN_LIMIT))
        self._tasks.add(task)
        task.add_done_callback(lambda done: self._finished(queue, entry, done))
        return await asyncio.shield(task)

    def _pick(self, queue: Lane) -> Entry:
        starved = [e for e in queue.waiting if e.passed >= STARVE_AFTER]
        if starved:
            # One protected turn, then everyone is counted afresh.
            chosen = min(starved, key=lambda e: e.order)
            for entry in queue.waiting:
                entry.passed = 0
            return chosen
        chosen = min(queue.waiting, key=lambda e: (RANK[e.priority], e.order))
        for entry in queue.waiting:
            if RANK[entry.priority] > RANK[chosen.priority]:
                entry.passed += 1
        return chosen

    def _dispatch(self, queue: Lane) -> None:
        # A cancelled waiter may not have removed itself yet.
        queue.waiting = [e for e in queue.waiting if not e.turn.done()]
        while queue.waiting and len(queue.running) < queue.slots and not self._closed:
            entry = self._pick(queue)
            queue.waiting.remove(entry)
            entry.started_at = iso(self.clock.now())
            queue.running.append(entry)
            entry.turn.set_result(None)
            self.changed()

    def _leave(self, queue: Lane, entry: Entry) -> None:
        if entry in queue.waiting:
            queue.waiting.remove(entry)
        if entry in queue.running:
            queue.running.remove(entry)
        self._dispatch(queue)
        self.changed()

    def _finished(self, queue: Lane, entry: Entry, task: asyncio.Task) -> None:
        self._tasks.discard(task)
        if not task.cancelled():
            task.exception()  # read it, in case the caller is no longer there to
        self._leave(queue, entry)

    def snapshot(self) -> list[dict[str, Any]]:
        """Each lane's running and waiting work: no more than its label, class and time."""

        def item(entry: Entry) -> dict[str, str | None]:
            since = entry.started_at or entry.queued_at
            return {"kind": entry.kind, "priority": entry.priority, "since": since}

        found = []
        for lane in self.lanes.values():
            waiting = sorted(
                (e for e in lane.waiting if not e.turn.done()),
                key=lambda e: (RANK[e.priority], e.order),
            )
            found.append(
                {
                    "name": lane.name,
                    "slots": lane.slots,
                    "running": [item(e) for e in lane.running],
                    "waiting": [item(e) for e in waiting],
                }
            )
        return found

    async def close(self) -> None:
        """Stops everything, running or waiting. Only for shutting core down."""
        self._closed = True
        for queue in self.lanes.values():
            for entry in queue.waiting:
                entry.turn.cancel()
        tasks = list(self._tasks)
        for task in tasks:
            task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await asyncio.gather(*tasks, return_exceptions=True)
