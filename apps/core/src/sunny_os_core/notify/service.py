"""Routes a notification to channels, holds it while the owner sleeps, and records the result.

A message is written down before it is sent. It is sent at most once: a row left "sending" by a
stop in mid-request is marked failed, not tried again.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Callable
from datetime import timedelta
from typing import get_args

from ..clock import Clock, iso, parse_iso, utc_iso
from ..db import Database
from ..schemas import ChannelId, Delivery, NotifyChannel, NotifyRoutes, Tier
from .base import Message, NotificationAdapter, SendError

log = logging.getLogger(__name__)

TIERS: tuple[str, ...] = get_args(Tier)
CHANNELS: tuple[str, ...] = get_args(ChannelId)
#: What each tier may be routed to.
ALLOWED: dict[str, tuple[str, ...]] = {
    "info": ("homeassistant",),
    "important": ("homeassistant",),
    "wake": ("homeassistant",),
}
PRIORITY = {"info": 3, "important": 4, "wake": 5}
ROUTES_KEY = "notify.routes"
SEND_TIMEOUT = 15.0
#: Wait before the second and third attempt.
RETRY_AFTER = (timedelta(minutes=1), timedelta(minutes=5))
REPEAT_WINDOW = timedelta(minutes=5)
HISTORY_DAYS = 30


def parse_routes(text: str) -> dict[str, list[str]]:
    """``info=homeassistant,wake=homeassistant``. A tier that is not named goes nowhere."""
    routes: dict[str, list[str]] = {tier: [] for tier in TIERS}
    for item in text.split(","):
        tier, sep, targets = item.partition("=")
        tier = tier.strip()
        if not sep or tier not in routes:
            continue
        for target in targets.split("+"):
            name = target.strip()
            if name in ALLOWED[tier] and name not in routes[tier]:
                routes[tier].append(name)
    return routes


def parse_limits(text: str) -> dict[str, tuple[int, int]]:
    """``homeassistant=20/600``: twenty messages in any ten minutes."""
    limits: dict[str, tuple[int, int]] = {}
    for item in text.split(","):
        name, sep, rate = item.partition("=")
        count, slash, seconds = rate.partition("/")
        numbers = (count.strip(), seconds.strip())
        if sep and slash and all(n.isdigit() and int(n) > 0 for n in numbers):
            limits[name.strip()] = (int(count), int(seconds))
    return limits


class Notifier:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        sleeping: Callable[[], bool],
        channels: dict[str, NotificationAdapter],
        default_routes: str,
        limits: str,
    ) -> None:
        self.db = db
        self.clock = clock
        self.sleeping = sleeping
        self.channels = channels
        self.defaults = parse_routes(default_routes)
        self.limits = parse_limits(limits)
        self._lock = asyncio.Lock()

    # ── routing ───────────────────────────────────────────────────────────────

    def routes(self) -> NotifyRoutes:
        saved = self.db.get(ROUTES_KEY) or self.defaults
        # Saved choices can name a channel that has since been removed.
        return NotifyRoutes.model_validate(
            {tier: [c for c in saved.get(tier, []) if c in ALLOWED[tier]] for tier in TIERS}
        )

    def set_routes(self, routes: NotifyRoutes) -> NotifyRoutes:
        body = routes.model_dump()
        for tier, targets in body.items():
            refused = [t for t in targets if t not in ALLOWED[tier]]
            if refused:
                raise ValueError(f"the {tier} tier cannot use {', '.join(refused)}")
            body[tier] = list(dict.fromkeys(targets))
        self.db.put(ROUTES_KEY, body)
        return self.routes()

    # ── queueing ──────────────────────────────────────────────────────────────

    def notify(
        self,
        tier: Tier,
        title: str,
        body: str,
        source: str,
        *,
        bypass_sleep: bool = False,
        exempt_limit: bool = False,
        priority: int | None = None,
        collapse: bool = False,
    ) -> list[int]:
        """Record a message for each channel of the tier. ``deliver_due`` sends it.

        ``collapse`` drops a repeat of the same message within five minutes.
        """
        now = self.clock.now()
        targets = getattr(self.routes(), tier) or [""]
        made = []
        for channel in targets:
            if collapse and self.db.one(
                "SELECT 1 AS x FROM deliveries WHERE channel = ? AND title = ? AND body = ? "
                "AND created_at > ?",
                (channel, title, body, utc_iso(now - REPEAT_WINDOW)),
            ):
                continue
            detail = ""
            if not channel:
                status, detail = "off", "this tier is routed nowhere"
            elif self.sleeping() and not bypass_sleep:
                status = "queued"
            else:
                status = "pending"
            made.append(
                self.db.run(
                    "INSERT INTO deliveries (created_at, tier, channel, title, body, source, "
                    "priority, bypass_sleep, exempt_limit, status, next_attempt_at, detail) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (
                        utc_iso(now),
                        tier,
                        channel,
                        title,
                        body,
                        source,
                        priority or PRIORITY[tier],
                        int(bypass_sleep),
                        int(exempt_limit),
                        status,
                        utc_iso(now),
                        detail,
                    ),
                )
            )
        return made

    def cancel(self, source: str) -> int:
        """Withdraw what has not been sent yet, for example a reminder already dealt with."""
        return self.db.change(
            "UPDATE deliveries SET status = 'cancelled' "
            "WHERE source = ? AND status IN ('queued', 'pending')",
            (source,),
        )

    # ── delivery ──────────────────────────────────────────────────────────────

    def recover(self) -> None:
        self.db.run(
            "UPDATE deliveries SET status = 'failed', "
            "detail = 'core stopped while sending; it may have arrived' WHERE status = 'sending'"
        )

    def prune(self) -> None:
        self.db.run(
            "DELETE FROM deliveries WHERE created_at < ? "
            "AND status NOT IN ('queued', 'pending', 'sending')",
            (utc_iso(self.clock.now() - timedelta(days=HISTORY_DAYS)),),
        )

    @property
    def busy(self) -> bool:
        return self._lock.locked()

    def _set(self, row_id: int, status: str, detail: str = "") -> None:
        self.db.run(
            "UPDATE deliveries SET status = ?, detail = ? WHERE id = ?", (status, detail, row_id)
        )

    async def deliver_due(self) -> None:
        async with self._lock:
            if self.sleeping():
                # Anything waiting for a retry waits for the morning as well.
                self.db.run(
                    "UPDATE deliveries SET status = 'queued' "
                    "WHERE status = 'pending' AND bypass_sleep = 0"
                )
            else:
                self.db.run(
                    "UPDATE deliveries SET status = 'pending', next_attempt_at = ? "
                    "WHERE status = 'queued'",
                    (utc_iso(self.clock.now()),),
                )
            done: set[int] = set()
            while True:
                rows = self.db.all(
                    "SELECT * FROM deliveries WHERE status = 'pending' AND next_attempt_at <= ? "
                    "ORDER BY bypass_sleep DESC, id",
                    (utc_iso(self.clock.now()),),
                )
                # Read again after every send: an alarm that fired meanwhile goes next.
                row = next((r for r in rows if r["id"] not in done), None)
                if row is None:
                    return
                done.add(row["id"])
                await self._deliver(row)

    async def _deliver(self, row: dict) -> None:
        # The owner may have fallen asleep during the batch.
        if self.sleeping() and not row["bypass_sleep"]:
            self._set(row["id"], "queued")
            return
        channel = self.channels.get(row["channel"])
        if channel is None or channel.mode == "unconfigured":
            self._set(row["id"], "unavailable", getattr(channel, "missing", "no such channel"))
            return
        now = self.clock.now()
        if not row["exempt_limit"] and (free := self._blocked_until(row["channel"])):
            if row["tier"] == "info":
                self._set(row["id"], "rate_limited", "too many messages; this one was dropped")
            else:
                self.db.run(
                    "UPDATE deliveries SET next_attempt_at = ?, "
                    "detail = 'waiting for the rate limit' WHERE id = ?",
                    (free, row["id"]),
                )
            return
        # Claimed before the request, and only if nobody cancelled it in the meantime.
        if not self.db.change(
            "UPDATE deliveries SET status = 'sending', attempts = attempts + 1 "
            "WHERE id = ? AND status = 'pending'",
            (row["id"],),
        ):
            return
        attempts = row["attempts"] + 1
        message = Message(row["title"], row["body"], row["tier"], row["priority"])
        try:
            await asyncio.wait_for(channel.send(message), SEND_TIMEOUT)
        except SendError as error:
            if error.retry and attempts <= len(RETRY_AFTER):
                self.db.run(
                    "UPDATE deliveries SET status = 'pending', next_attempt_at = ?, detail = ? "
                    "WHERE id = ?",
                    (utc_iso(now + RETRY_AFTER[attempts - 1]), str(error), row["id"]),
                )
            else:
                self._set(row["id"], "failed", str(error))
        except TimeoutError:
            self._set(row["id"], "failed", "no answer in time; it may have arrived")
        except Exception as error:
            log.warning("notification %s failed: %s", row["id"], type(error).__name__)
            self._set(row["id"], "failed", type(error).__name__)
        else:
            self.db.run(
                "UPDATE deliveries SET status = 'sent', sent_at = ?, detail = '' WHERE id = ?",
                (utc_iso(self.clock.now()), row["id"]),
            )

    def _blocked_until(self, channel: str) -> str | None:
        """When the channel may send again, or None if it may send now."""
        if channel not in self.limits:
            return None
        count, seconds = self.limits[channel]
        window = timedelta(seconds=seconds)
        sent = self.db.all(
            "SELECT sent_at FROM deliveries WHERE channel = ? AND sent_at > ? "
            "ORDER BY sent_at DESC",
            (channel, utc_iso(self.clock.now() - window)),
        )
        if len(sent) < count:
            return None
        return utc_iso(parse_iso(sent[count - 1]["sent_at"]) + window)

    # ── reads ─────────────────────────────────────────────────────────────────

    def _item(self, row: dict) -> Delivery:
        local = {
            key: iso(self.clock.local(parse_iso(row[key]))) if row[key] else None
            for key in ("created_at", "sent_at")
        }
        return Delivery.model_validate({**row, **local})

    def history(self, limit: int = 50) -> list[Delivery]:
        rows = self.db.all("SELECT * FROM deliveries ORDER BY id DESC LIMIT ?", (limit,))
        return [self._item(r) for r in rows]

    def get(self, ids: list[int]) -> list[Delivery]:
        found = [self.db.one("SELECT * FROM deliveries WHERE id = ?", (i,)) for i in ids]
        return [self._item(r) for r in found if r]

    def channel_list(self) -> list[NotifyChannel]:
        return [
            NotifyChannel.model_validate(
                {
                    "id": name,
                    "name": channel.name,
                    "mode": channel.mode,
                    "limit": self.limits.get(name, (None, None))[0],
                    "window_seconds": self.limits.get(name, (None, None))[1],
                }
            )
            for name, channel in self.channels.items()
        ]
