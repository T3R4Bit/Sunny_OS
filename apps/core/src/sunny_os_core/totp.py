"""Time-based one-time codes (RFC 6238), as authenticator apps make them."""

from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
from urllib.parse import quote

STEP = 30
DIGITS = 6


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode()


def code_at(secret: str, counter: int) -> str:
    key = base64.b32decode(secret)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    number = struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF
    return str(number % 10**DIGITS).zfill(DIGITS)


def match(secret: str, code: str, now: float) -> int | None:
    """The time step a code belongs to, allowing one step of clock difference either way."""
    given = code.replace(" ", "").encode()
    current = int(now // STEP)
    for counter in (current, current - 1, current + 1):
        if hmac.compare_digest(code_at(secret, counter).encode(), given):
            return counter
    return None


def setup_uri(secret: str, username: str) -> str:
    return f"otpauth://totp/Sunny%20OS:{quote(username)}?secret={secret}&issuer=Sunny%20OS"
