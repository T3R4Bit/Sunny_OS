"""Network allowlist, security headers and rate limiting (pure ASGI, covers WebSockets)."""

from __future__ import annotations

import ipaddress
import time
from collections.abc import Callable
from typing import Any

from .config import Network

#: Players and boards a page may show, once the owner presses "Show". The web app's `notes/sites.ts`
#: makes their addresses, and the desktop app's `tauri.conf.json` repeats this list.
FRAMES = (
    "https://www.youtube-nocookie.com",
    "https://player.vimeo.com",
    "https://open.spotify.com",
    "https://www.figma.com",
    "https://www.loom.com",
    "https://www.google.com",
)

CSP = "; ".join(
    [
        "default-src 'self'",
        "script-src 'self'",
        "style-src 'self'",
        "img-src 'self' data: blob:",
        "font-src 'self'",
        "connect-src 'self'",
        "worker-src 'self' blob:",
        "object-src 'none'",
        f"frame-src {' '.join(FRAMES)}",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
    ]
)

HEADERS = [
    (b"content-security-policy", CSP.encode()),
    (b"x-content-type-options", b"nosniff"),
    (b"referrer-policy", b"no-referrer"),
    (b"x-frame-options", b"DENY"),
    # The microphone only for Sunny OS's own pages, for speaking a message; never for frames.
    (b"permissions-policy", b"camera=(), microphone=(self), geolocation=()"),
]


def _within(address: str, networks: list[Network]) -> bool:
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return any(ip.version == net.version and ip in net for net in networks)


def client_ip(peer: str, forwarded_for: str, proxies: list[Network]) -> str:
    """The real source: walk X-Forwarded-For from the right only through trusted proxies."""
    if not forwarded_for or not _within(peer, proxies):
        return peer
    hops = [h.strip() for h in forwarded_for.split(",") if h.strip()]
    for hop in reversed(hops):
        if not _within(hop, proxies):
            return hop
    return hops[0] if hops else peer


class NetworkGuard:
    """Rejects any source address outside the allowlist and adds security headers."""

    def __init__(self, app: Any, allowed: list[Network], proxies: list[Network]) -> None:
        self.app = app
        self.allowed = allowed
        self.proxies = proxies

    async def __call__(self, scope: dict, receive: Callable, send: Callable) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        headers = dict(scope.get("headers") or [])
        peer = (scope.get("client") or ("", 0))[0]
        source = client_ip(peer, headers.get(b"x-forwarded-for", b"").decode(), self.proxies)
        if not _within(source, self.allowed):
            if scope["type"] == "websocket":
                await send({"type": "websocket.close", "code": 4403})
                return
            await send(
                {
                    "type": "http.response.start",
                    "status": 403,
                    "headers": [(b"content-type", b"application/json"), *HEADERS],
                }
            )
            await send(
                {"type": "http.response.body", "body": b'{"detail":"source address not allowed"}'}
            )
            return
        scope.setdefault("state", {})["source_ip"] = source

        async def send_with_headers(message: dict) -> None:
            if message["type"] == "http.response.start":
                present = {name.lower() for name, _ in message.get("headers", [])}
                message["headers"] = [
                    *message.get("headers", []),
                    *[h for h in HEADERS if h[0] not in present],
                ]
            await send(message)

        await self.app(scope, receive, send_with_headers)


class RateLimiter:
    """Token bucket per key."""

    def __init__(
        self, capacity: int, per_seconds: float, now: Callable[[], float] = time.monotonic
    ) -> None:
        self.capacity = capacity
        self.rate = capacity / per_seconds
        self.now = now
        self._buckets: dict[str, tuple[float, float]] = {}

    def allow(self, key: str) -> bool:
        current = self.now()
        tokens, stamp = self._buckets.get(key, (float(self.capacity), current))
        tokens = min(self.capacity, tokens + (current - stamp) * self.rate)
        if tokens < 1:
            self._buckets[key] = (tokens, current)
            return False
        self._buckets[key] = (tokens - 1, current)
        return True
