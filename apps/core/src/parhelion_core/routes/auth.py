from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..auth import PRESETS, Device
from ..schemas import (
    DeviceCreate,
    DeviceCreated,
    DeviceRow,
    FixtureLoginRequest,
    LoginRequest,
    Ok,
    SessionInfo,
)
from .deps import COOKIE, Core, authenticate, get_core, require, same_origin

router = APIRouter(prefix="/api", tags=["auth"])


def _info(core: Core, device: Device | None) -> SessionInfo:
    return SessionInfo(
        authenticated=device is not None,
        fixtures=core.settings.fixtures,
        device_id=device.id if device else None,
        device_name=device.name if device else None,
        scopes=sorted(device.scopes) if device else [],
    )


def _set_cookie(core: Core, response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE,
        token,
        max_age=60 * 60 * 24 * 365,
        httponly=True,
        secure=core.settings.cookie_secure,
        samesite="strict",
        path="/",
    )


def _guard_login(core: Core, request: Request) -> None:
    if not same_origin(request):
        raise HTTPException(403, "cross-origin request refused")
    source = request.scope.get("state", {}).get("source_ip", "unknown")
    if not core.login_limit.allow(source):
        raise HTTPException(429, "too many sign-in attempts")


@router.get("/auth/session", response_model=SessionInfo)
def session(request: Request, core: Core = Depends(get_core)) -> SessionInfo:
    try:
        device = authenticate(request, check_origin=False)
    except HTTPException:
        device = None
    return _info(core, device)


@router.post("/auth/login", response_model=SessionInfo)
def login(
    body: LoginRequest, request: Request, response: Response, core: Core = Depends(get_core)
) -> SessionInfo:
    _guard_login(core, request)
    device = core.auth.verify(body.token.strip())
    if not device:
        raise HTTPException(401, "token not recognised")
    _set_cookie(core, response, body.token.strip())
    return _info(core, device)


@router.post("/auth/fixture-login", response_model=SessionInfo)
def fixture_login(
    body: FixtureLoginRequest,
    request: Request,
    response: Response,
    core: Core = Depends(get_core),
) -> SessionInfo:
    """Fixture mode only: sign in without a credential."""
    if not core.settings.fixtures:
        raise HTTPException(404, "not found")
    if not same_origin(request):
        raise HTTPException(403, "cross-origin request refused")
    name = f"fixture {body.profile}"
    # Each browser gets its own device, so one tab signing in never signs out another.
    device, token = core.auth.create(name, PRESETS[body.profile])
    _set_cookie(core, response, token)
    return _info(core, device)


@router.post("/auth/logout", response_model=Ok, dependencies=[Depends(require(kiosk=True))])
def logout(response: Response) -> Ok:
    response.delete_cookie(COOKIE, path="/")
    return Ok()


@router.get("/devices", response_model=list[DeviceRow], dependencies=[Depends(require("admin"))])
def devices(core: Core = Depends(get_core)) -> list[DeviceRow]:
    return [DeviceRow(**row) for row in core.auth.list()]


@router.post("/devices", response_model=DeviceCreated, dependencies=[Depends(require("admin"))])
def create_device(body: DeviceCreate, core: Core = Depends(get_core)) -> DeviceCreated:
    device, token = core.auth.create(body.name, PRESETS[body.preset])
    return DeviceCreated(id=device.id, token=token, scopes=sorted(device.scopes))


@router.delete("/devices/{device_id}", response_model=Ok, dependencies=[Depends(require("admin"))])
def revoke_device(device_id: str, core: Core = Depends(get_core)) -> Ok:
    if not core.auth.revoke(device_id):
        raise HTTPException(404, "no active device with that id")
    return Ok()
