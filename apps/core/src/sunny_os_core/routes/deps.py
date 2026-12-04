"""Authentication and scope checks shared by every route."""

from __future__ import annotations

from collections.abc import Callable
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

from fastapi import HTTPException, Request
from starlette.requests import HTTPConnection

from ..auth import Device

if TYPE_CHECKING:
    from ..container import Core as Core
else:
    from typing import Any as Core

COOKIE = "sunny_os_session"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}


def get_core(request: Request) -> Core:
    return request.app.state.core


def same_origin(connection: HTTPConnection) -> bool:
    """Browser writes with a cookie must come from the page core itself served."""
    origin = connection.headers.get("origin")
    if not origin:
        return True
    return urlsplit(origin).netloc == connection.headers.get("host")


def source_ip(connection: HTTPConnection) -> str | None:
    """The caller's address, as the network guard resolved it."""
    return connection.scope.get("state", {}).get("source_ip")


def authenticate(connection: HTTPConnection, *, check_origin: bool) -> Device:
    core = connection.app.state.core
    header = connection.headers.get("authorization", "")
    if header.lower().startswith("bearer "):
        device = core.auth.verify(header[7:].strip(), source_ip(connection))
    else:
        token = connection.cookies.get(COOKIE, "")
        device = core.auth.verify(token, source_ip(connection)) if token else None
        if device and check_origin and not same_origin(connection):
            raise HTTPException(403, "cross-origin request refused")
    if not device:
        raise HTTPException(401, "not signed in")
    return device


def require(*scopes: str, kiosk: bool = False, any_of: tuple[str, ...] = ()) -> Callable:
    """All of ``scopes`` (and one of ``any_of``). A kiosk device is refused unless allowed."""

    def dependency(request: Request) -> Device:
        device = authenticate(request, check_origin=request.method not in SAFE_METHODS)
        if device.is_kiosk and not kiosk:
            raise HTTPException(403, "not available on a kiosk")
        missing = [s for s in scopes if s not in device.scopes]
        if missing:
            raise HTTPException(403, f"missing scope: {', '.join(missing)}")
        if any_of and not device.scopes.intersection(any_of):
            raise HTTPException(403, f"needs one of: {', '.join(any_of)}")
        return device

    return dependency
