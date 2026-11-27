"""Per-device tokens with scopes."""

from __future__ import annotations

import hashlib
import json
import secrets
from dataclasses import dataclass

from .clock import Clock, iso
from .db import Database

SCOPES = ("read", "chat", "approve", "finance:read", "signals:write", "kiosk", "admin")

PRESETS: dict[str, tuple[str, ...]] = {
    "desktop": ("read", "chat", "approve", "finance:read", "signals:write", "admin"),
    "web": ("read", "chat", "approve", "finance:read", "admin"),
    "phone": ("signals:write",),
    # The Pi: read, kiosk restrictions, and the sleep toggle (granted by the kiosk scope).
    "kiosk": ("read", "kiosk"),
}

TOKEN_PREFIX = "phl_"  # noqa: S105 - a prefix, not a secret


@dataclass(frozen=True)
class Device:
    id: str
    name: str
    scopes: frozenset[str]

    @property
    def is_kiosk(self) -> bool:
        return "kiosk" in self.scopes

    @property
    def data_scopes(self) -> frozenset[str]:
        """Scopes used to filter pushed data. A kiosk never receives finance data."""
        if self.is_kiosk:
            return self.scopes - {"finance:read"}
        return self.scopes


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class AuthStore:
    def __init__(self, db: Database, clock: Clock) -> None:
        self.db = db
        self.clock = clock

    def create(self, name: str, scopes: list[str] | tuple[str, ...]) -> tuple[Device, str]:
        unknown = set(scopes) - set(SCOPES)
        if unknown:
            raise ValueError(f"unknown scopes: {', '.join(sorted(unknown))}")
        granted = set(scopes)
        if "kiosk" in granted:
            granted &= {"read", "kiosk"}
        token = TOKEN_PREFIX + secrets.token_urlsafe(32)
        device = Device(secrets.token_hex(8), name, frozenset(granted))
        self.db.run(
            "INSERT INTO devices (id, name, token_hash, scopes, created_at) VALUES (?,?,?,?,?)",
            (
                device.id,
                name,
                hash_token(token),
                json.dumps(sorted(granted)),
                iso(self.clock.now()),
            ),
        )
        return device, token

    def verify(self, token: str) -> Device | None:
        if not token.startswith(TOKEN_PREFIX):
            return None
        row = self.db.one(
            "SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL",
            (hash_token(token),),
        )
        if not row:
            return None
        now = iso(self.clock.now())
        if (row["last_seen"] or "")[:16] != now[:16]:
            self.db.run("UPDATE devices SET last_seen = ? WHERE id = ?", (now, row["id"]))
        return Device(row["id"], row["name"], frozenset(json.loads(row["scopes"])))

    def active(self, device_id: str) -> bool:
        return (
            self.db.one(
                "SELECT 1 AS x FROM devices WHERE id = ? AND revoked_at IS NULL", (device_id,)
            )
            is not None
        )

    def list(self) -> list[dict]:
        rows = self.db.all(
            "SELECT id, name, scopes, created_at, last_seen, revoked_at FROM devices "
            "ORDER BY created_at DESC"
        )
        for row in rows:
            row["scopes"] = json.loads(row["scopes"])
        return rows

    def revoke(self, device_id: str) -> bool:
        if not self.active(device_id):
            return False
        self.db.run(
            "UPDATE devices SET revoked_at = ? WHERE id = ?",
            (iso(self.clock.now()), device_id),
        )
        return True

    def reuse(self, name: str, scopes: tuple[str, ...]) -> tuple[Device, str]:
        """Fixture logins: keep one live device per name instead of piling them up."""
        for row in self.list():
            if row["name"] == name and not row["revoked_at"]:
                self.revoke(row["id"])
        return self.create(name, scopes)
