"""The owner's password, kept as a salted scrypt hash."""

from __future__ import annotations

import hashlib
import hmac
import secrets

MIN_LENGTH = 12
MAX_LENGTH = 256
_N, _R, _P = 2**15, 8, 1
# scrypt needs 128 * r * n bytes (32 MB here); OpenSSL's default ceiling is just that.
_MAX_MEMORY = 64 * 1024 * 1024


def _derive(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    return hashlib.scrypt(password.encode(), salt=salt, n=n, r=r, p=p, maxmem=_MAX_MEMORY, dklen=32)


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    digest = _derive(password, salt, _N, _R, _P)
    return f"scrypt${_N}${_R}${_P}${salt.hex()}${digest.hex()}"


def check_password(password: str, stored: str) -> bool:
    _, n, r, p, salt, digest = stored.split("$")
    found = _derive(password, bytes.fromhex(salt), int(n), int(r), int(p))
    return hmac.compare_digest(found, bytes.fromhex(digest))


#: Checked when the username is wrong, so that takes as long as a wrong password.
DECOY = hash_password(secrets.token_urlsafe(32))
