"""The owner's password sign-in, and narrow keys for devices that cannot type one.

Both are rows in ``devices``: a ``session`` is made by signing in and lapses when unused, and a
``key`` is made for the Pi screen or the iPhone shortcuts.
"""

from __future__ import annotations

import hashlib
import json
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta

from . import totp
from .clock import Clock, iso
from .db import Database
from .passwords import DECOY, MAX_LENGTH, MIN_LENGTH, check_password, hash_password

SCOPES = (
    "read",
    "chat",
    "approve",
    "finance:read",
    "signals:write",
    "kiosk",
    "admin",
    "update",
    "workspace",
)

PRESETS: dict[str, tuple[str, ...]] = {
    "desktop": ("read", "chat", "approve", "finance:read", "signals:write", "admin"),
    "web": ("read", "chat", "approve", "finance:read", "admin"),
    "phone": ("signals:write",),
    # The Pi: read, kiosk restrictions, and the sleep toggle (granted by the kiosk scope).
    "kiosk": ("read", "kiosk"),
    # The updater on the Pi: asks whether an update is wanted, and says how it went.
    "updater": ("update",),
    # Sunny, Claude and other assistants: the workspace over /mcp, and nothing else.
    "assistant": ("workspace",),
}
#: The only presets a key may have. Everything wider needs the password.
KEY_PRESETS = ("phone", "kiosk", "updater", "assistant")
SESSION_IDLE = timedelta(days=30)

TOKEN_PREFIX = "sos_"  # noqa: S105 - a prefix, not a secret
#: How many devices are remembered as having given a code.
TRUSTED_LIMIT = 20


class CodeNeeded(Exception):
    """The password was right, and a one-time code is still owed."""


@dataclass(frozen=True)
class Device:
    id: str
    name: str
    scopes: frozenset[str]
    #: Set for password sign-ins, so that signing in again finds the same dashboard.
    layout_id: str | None = None

    @property
    def layout_key(self) -> str:
        return self.layout_id or self.id

    @property
    def is_kiosk(self) -> bool:
        return "kiosk" in self.scopes

    @property
    def data_scopes(self) -> frozenset[str]:
        """Scopes used to filter pushed data. A kiosk never receives finance data."""
        if self.is_kiosk:
            return self.scopes - {"finance:read"}
        return self.scopes


def is_narrow(scopes: set[str] | frozenset[str]) -> bool:
    """Whether these are exactly the scopes of a key preset."""
    return any(scopes == set(PRESETS[name]) for name in KEY_PRESETS)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


class AuthStore:
    def __init__(self, db: Database, clock: Clock) -> None:
        self.db = db
        self.clock = clock

    def create(
        self,
        name: str,
        scopes: list[str] | tuple[str, ...],
        kind: str = "key",
        layout_id: str | None = None,
    ) -> tuple[Device, str]:
        unknown = set(scopes) - set(SCOPES)
        if unknown:
            raise ValueError(f"unknown scopes: {', '.join(sorted(unknown))}")
        granted = set(scopes)
        if "kiosk" in granted:
            granted &= {"read", "kiosk"}
        token = TOKEN_PREFIX + secrets.token_urlsafe(32)
        device = Device(secrets.token_hex(8), name, frozenset(granted), layout_id)
        self.db.run(
            "INSERT INTO devices (id, name, token_hash, scopes, created_at, kind, layout_id) "
            "VALUES (?,?,?,?,?,?,?)",
            (
                device.id,
                name,
                hash_token(token),
                json.dumps(sorted(granted)),
                iso(self.clock.now()),
                kind,
                layout_id,
            ),
        )
        return device, token

    def verify(self, token: str, source: str | None = None) -> Device | None:
        """The device behind a token. ``source`` is kept, so a key used from elsewhere shows."""
        if not token.startswith(TOKEN_PREFIX):
            return None
        row = self.db.one(
            "SELECT * FROM devices WHERE token_hash = ? AND revoked_at IS NULL",
            (hash_token(token),),
        )
        if not row:
            return None
        if self._lapsed(row):
            self.revoke(row["id"])
            return None
        now = iso(self.clock.now())
        moved = source is not None and source != row["last_ip"]
        if moved or (row["last_seen"] or "")[:16] != now[:16]:
            self.db.run(
                "UPDATE devices SET last_seen = ?, last_ip = ? WHERE id = ?",
                (now, source or row["last_ip"], row["id"]),
            )
        scopes = frozenset(json.loads(row["scopes"]))
        return Device(row["id"], row["name"], scopes, row["layout_id"])

    def active(self, device_id: str) -> bool:
        """Whether a device may still be served. A sign-in left unused too long is ended here."""
        row = self.db.one("SELECT * FROM devices WHERE id = ? AND revoked_at IS NULL", (device_id,))
        if row and self._lapsed(row):
            self.revoke(device_id)
            return False
        return row is not None

    def touch(self, device_id: str) -> None:
        """Counts use that is not a request, such as activity reported on an open socket."""
        if self.active(device_id):
            self.db.run(
                "UPDATE devices SET last_seen = ? WHERE id = ?",
                (iso(self.clock.now()), device_id),
            )

    def _lapsed(self, row: dict) -> bool:
        if row["kind"] != "session":
            return False
        used = datetime.fromisoformat(row["last_seen"] or row["created_at"])
        return self.clock.now() - used > SESSION_IDLE

    def account(self) -> str | None:
        """The owner's username, once a password has been set."""
        stored = self.db.get("account")
        return stored["username"] if stored else None

    def set_password(self, username: str, password: str) -> int:
        """Sets the sign-in and signs out everything it does not cover.

        Every session ends, and so does every old token that could do more than a key may.
        Returns how many were revoked.
        """
        username = username.strip()
        if not username or len(username) > 64:
            raise ValueError("the username must be 1 to 64 characters")
        if not MIN_LENGTH <= len(password) <= MAX_LENGTH:
            raise ValueError(f"the password must be {MIN_LENGTH} to {MAX_LENGTH} characters")
        stored = {"username": username, "password": hash_password(password)}
        with self.db.transaction():
            self.db.put("account", stored)
            self.db.put("trusted", [])
            ended = [
                row["id"]
                for row in self.db.all("SELECT * FROM devices WHERE revoked_at IS NULL")
                if row["kind"] == "session" or not is_narrow(set(json.loads(row["scopes"])))
            ]
            for device_id in ended:
                self.revoke(device_id)
        return len(ended)

    def two_factor(self) -> bool:
        return bool(self.db.get("totp"))

    def enable_two_factor(self, secret: str, code: str) -> bool:
        """Turns codes on once one from the new secret proves the app has it."""
        used = totp.match(secret, code, self.clock.now().timestamp())
        if used is None:
            return False
        with self.db.transaction():
            self.db.put("totp", {"secret": secret, "used": used})
            self.db.put("trusted", [])
        return True

    def disable_two_factor(self) -> None:
        with self.db.transaction():
            self.db.put("totp", None)
            self.db.put("trusted", [])

    def is_trusted(self, token: str | None) -> bool:
        return token is not None and hash_token(token) in self.db.get("trusted", [])

    def trust(self) -> str:
        """Remembers the device that just gave a code, so it is not asked again."""
        token = secrets.token_urlsafe(32)
        with self.db.transaction():
            kept = [*self.db.get("trusted", []), hash_token(token)]
            self.db.put("trusted", kept[-TRUSTED_LIMIT:])
        return token

    def _use_code(self, code: str) -> bool:
        """Accepts a current code once. The same code cannot be replayed."""
        with self.db.transaction():
            stored = self.db.get("totp")
            used = totp.match(stored["secret"], code, self.clock.now().timestamp())
            if used is None or used <= stored["used"]:
                return False
            self.db.put("totp", {**stored, "used": used})
        return True

    def sign_in(
        self,
        username: str,
        password: str,
        name: str,
        scopes: tuple[str, ...],
        code: str | None = None,
        trusted: str | None = None,
    ) -> tuple[Device, str] | None:
        """``None`` for a wrong name or password. Raises ``CodeNeeded`` for the second step."""
        stored = self.db.get("account")
        if not stored or len(password) > MAX_LENGTH:
            return None
        known = username.strip().casefold() == stored["username"].casefold()
        matches = check_password(password, stored["password"] if known else DECOY)
        # Read again: the password may have changed while it was being checked.
        if not (known and matches) or self.db.get("account") != stored:
            return None
        if self.two_factor() and not self.is_trusted(trusted):
            if not code:
                raise CodeNeeded("code required")
            if not self._use_code(code):
                raise CodeNeeded("wrong code")
        # By the kind of sign-in ("Desktop app", "Browser on iPhone"), not by this one.
        return self.create(name, scopes, kind="session", layout_id=f"sign-in: {name}")

    def key_for(self, token: str, source: str | None = None) -> Device | None:
        """The device behind a kiosk key. A session or any other token is not one."""
        device = self.verify(token, source)
        if not device or not device.is_kiosk:
            return None
        row = self.db.one("SELECT kind FROM devices WHERE id = ?", (device.id,))
        return device if row and row["kind"] == "key" else None

    def end_session(self, device_id: str) -> None:
        self.db.run(
            "UPDATE devices SET revoked_at = ? "
            "WHERE id = ? AND kind = 'session' AND revoked_at IS NULL",
            (iso(self.clock.now()), device_id),
        )

    def list(self) -> list[dict]:
        for row in self.db.all("SELECT * FROM devices WHERE revoked_at IS NULL"):
            if self._lapsed(row):
                self.revoke(row["id"])
        rows = self.db.all(
            "SELECT id, name, kind, scopes, created_at, last_seen, last_ip, revoked_at "
            "FROM devices ORDER BY created_at DESC"
        )
        for row in rows:
            row["scopes"] = json.loads(row["scopes"])
        return rows

    def revoke(self, device_id: str) -> bool:
        changed = self.db.change(
            "UPDATE devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
            (iso(self.clock.now()), device_id),
        )
        return changed > 0

    def reuse(self, name: str, scopes: tuple[str, ...]) -> tuple[Device, str]:
        """Fixture logins: keep one live device per name instead of piling them up."""
        for row in self.list():
            if row["name"] == name and not row["revoked_at"]:
                self.revoke(row["id"])
        return self.create(name, scopes)
