from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..auth import PRESETS, CodeNeeded, Device
from ..schemas import (
    DeviceCreate,
    DeviceCreated,
    DeviceRow,
    FixtureLoginRequest,
    KeyRequest,
    LoginRequest,
    LoginResult,
    Ok,
    SessionInfo,
)
from .deps import COOKIE, Core, authenticate, get_core, require, same_origin, source_ip

router = APIRouter(prefix="/api", tags=["auth"])
#: Marks a browser that has already given a one-time code.
TRUSTED_COOKIE = "sunny_os_trusted"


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


def _browser(request: Request) -> str:
    """A short name for the sign-in list, from what the browser says it is."""
    agent = request.headers.get("user-agent", "")
    for mark, name in (
        ("iPhone", "iPhone"),
        ("iPad", "iPad"),
        ("Android", "Android"),
        ("Windows", "Windows"),
        ("Macintosh", "Mac"),
        ("Linux", "Linux"),
    ):
        if mark in agent:
            return f"Browser on {name}"
    return "Browser"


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


@router.post("/auth/login", response_model=LoginResult)
def login(
    body: LoginRequest, request: Request, response: Response, core: Core = Depends(get_core)
) -> LoginResult:
    _guard_login(core, request)
    if not core.auth.account():
        raise HTTPException(409, "no password is set yet; run: uv run core set-password")
    desktop = body.client == "desktop"
    trusted = body.trusted if desktop else request.cookies.get(TRUSTED_COOKIE)
    try:
        made = core.auth.sign_in(
            body.username,
            body.password,
            "Desktop app" if desktop else _browser(request),
            PRESETS[body.client],
            code=body.code,
            trusted=trusted,
        )
    except CodeNeeded as needed:
        raise HTTPException(401, str(needed)) from None
    if not made:
        raise HTTPException(401, "wrong username or password")
    device, token = made
    remember = None
    if core.auth.two_factor() and not core.auth.is_trusted(trusted):
        remember = core.auth.trust()
    if not desktop:
        _set_cookie(core, response, token)
        if remember:
            response.set_cookie(
                TRUSTED_COOKIE,
                remember,
                max_age=60 * 60 * 24 * 365,
                httponly=True,
                secure=core.settings.cookie_secure,
                samesite="strict",
                path="/api/auth",
            )
    return LoginResult(
        **_info(core, device).model_dump(),
        token=token if desktop else None,
        trusted=remember if desktop else None,
    )


@router.post("/auth/key", response_model=SessionInfo)
def key_login(
    body: KeyRequest, request: Request, response: Response, core: Core = Depends(get_core)
) -> SessionInfo:
    """The Pi screen's way in: its own key, which can only ever show the kiosk."""
    _guard_login(core, request)
    token = body.key.strip()
    device = core.auth.key_for(token, source_ip(request))
    if not device:
        raise HTTPException(401, "that is not a Pi screen key")
    _set_cookie(core, response, token)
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
    kind = "key" if body.profile == "kiosk" else "session"
    device, token = core.auth.create(name, PRESETS[body.profile], kind=kind)
    _set_cookie(core, response, token)
    return _info(core, device)


@router.post("/auth/logout", response_model=Ok)
def logout(
    response: Response,
    device: Device = Depends(require(kiosk=True)),
    core: Core = Depends(get_core),
) -> Ok:
    core.auth.end_session(device.id)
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
