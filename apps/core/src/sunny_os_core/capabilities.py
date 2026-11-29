"""The one list of integrations: set up or not, working or not, and when keys run out.

Probes only read. A capability carries the names of its settings and never their values; every
message that came from an outside system is scrubbed before it is kept.
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date, timedelta

from .adapters import SourceError, Unconfigured
from .clock import Clock, iso, parse_iso
from .db import Database
from .hermes.base import HermesUnavailable
from .logging_setup import redact
from .schemas import Capability, CapabilityStatus

log = logging.getLogger(__name__)

CHECK_EVERY = timedelta(minutes=15)
PROBE_TIMEOUT = 20.0
DETAIL_LIMIT = 200


class Pending(Exception):
    """Configured, but there is nothing to judge it by yet."""


@dataclass(frozen=True)
class Integration:
    id: str
    name: str
    #: "real", "fixture" or "unconfigured", read when asked.
    mode: Callable[[], str]
    settings: tuple[str, ...]
    #: Raises when the integration does not work. Must not change or send anything.
    probe: Callable[[], Awaitable[None]]
    #: Shown while it is not configured.
    missing: str = ""


class CapabilityRegistry:
    def __init__(
        self,
        db: Database,
        clock: Clock,
        integrations: list[Integration],
        secrets: list[str],
        key_expiry: dict[str, str],
        timeout: float = PROBE_TIMEOUT,
    ) -> None:
        self.db = db
        self.clock = clock
        self.integrations = {i.id: i for i in integrations}
        self.secrets = secrets
        self.timeout = timeout
        self.expiry: dict[str, date] = {}
        for key, value in key_expiry.items():
            try:
                if key not in self.integrations:
                    raise ValueError
                self.expiry[key] = date.fromisoformat(value)
            except ValueError:
                # The value is not logged: a key pasted here by mistake must not reach the log.
                log.warning("SUNNY_OS_KEY_EXPIRY: an entry was ignored (use name=YYYY-MM-DD)")
        self._lock = asyncio.Lock()

    def scrub(self, text: str) -> str:
        for secret in self.secrets:
            text = text.replace(secret, "[redacted]")
        return redact(text)[:DETAIL_LIMIT]

    async def _probe(self, integration: Integration) -> tuple[CapabilityStatus, str]:
        if integration.mode() == "unconfigured":
            return "not_configured", integration.missing
        try:
            await asyncio.wait_for(integration.probe(), self.timeout)
        except Pending as waiting:
            return "unchecked", self.scrub(str(waiting))
        except Unconfigured as error:
            return "not_configured", self.scrub(str(error))
        except TimeoutError:
            return "failing", "no answer in time"
        except (SourceError, HermesUnavailable) as error:
            return "failing", self.scrub(str(error))
        except Exception as error:
            # An unexpected message could quote anything, so only its type is kept.
            log.warning("capability %s: %s", integration.id, type(error).__name__)
            return "failing", type(error).__name__
        return "connected", ""

    async def _check_one(self, integration: Integration) -> None:
        status, detail = await self._probe(integration)
        now = iso(self.clock.now())
        previous = self.db.get(f"capability.{integration.id}") or {}
        self.db.put(
            f"capability.{integration.id}",
            {
                "status": status,
                "detail": detail,
                "last_checked": now,
                "last_ok": now if status == "connected" else previous.get("last_ok"),
            },
        )

    async def check(self) -> None:
        async with self._lock:
            await asyncio.gather(*(self._check_one(i) for i in self.integrations.values()))
            self.db.put("capabilities.checked", iso(self.clock.now()))

    def due(self) -> bool:
        last = self.db.get("capabilities.checked")
        return not last or self.clock.now() - parse_iso(last) >= CHECK_EVERY

    async def check_due(self) -> None:
        if self.due() and not self._lock.locked():
            await self.check()

    def list(self) -> list[Capability]:
        today = self.clock.now().date()
        out = []
        for integration in self.integrations.values():
            mode = integration.mode()
            saved = self.db.get(f"capability.{integration.id}") or {}
            # A result saved before the settings changed does not describe what is set up now.
            if mode == "unconfigured":
                status, detail = "not_configured", saved.get("detail") or integration.missing
                if saved.get("status") != "not_configured":
                    detail = integration.missing
            elif saved.get("status") in (None, "not_configured"):
                status, detail = "unchecked", ""
            else:
                status, detail = saved["status"], saved.get("detail", "")
            expires = self.expiry.get(integration.id)
            out.append(
                Capability.model_validate(
                    {
                        "id": integration.id,
                        "name": integration.name,
                        "status": status,
                        "fixture": mode == "fixture",
                        "detail": detail,
                        "settings": list(integration.settings),
                        "last_checked": saved.get("last_checked"),
                        "last_ok": saved.get("last_ok"),
                        "key_expires": expires.isoformat() if expires else None,
                        "expires_in_days": (expires - today).days if expires else None,
                    }
                )
            )
        return out
