"""Updating the Pi screen: asked for by a person, carried out by the updater on the Pi."""

from __future__ import annotations

import hashlib

from fastapi import APIRouter, Depends, HTTPException, Request

from .. import __version__
from ..auth import Device
from ..pi import Busy
from ..schemas import Build, PiAsk, PiReport, PiTask, PiUpdate
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["pi"])
#: A signed-in owner, or the Pi screen's own buttons.
person = require("read", kiosk=True, any_of=("admin", "kiosk"))
#: The updater's key, which can do nothing else.
updater = require("update")


@router.get("/build", response_model=Build, dependencies=[Depends(require("read", kiosk=True))])
def build(request: Request) -> Build:
    dist = request.app.state.web_dist
    page = (dist / "index.html").read_bytes() if dist else b""
    return Build(version=__version__, web=hashlib.sha256(page).hexdigest()[:16])


@router.get("/pi/update", response_model=PiUpdate, dependencies=[Depends(person)])
def status(core: Core = Depends(get_core)) -> PiUpdate:
    return core.pi.state()


@router.post("/pi/update", response_model=PiUpdate)
async def ask(
    body: PiAsk, device: Device = Depends(person), core: Core = Depends(get_core)
) -> PiUpdate:
    if not core.pi_limit.allow(device.id):
        raise HTTPException(429, "too many requests; wait a minute")
    try:
        return core.pi.ask(body.action)
    except Busy as error:
        raise HTTPException(409, str(error)) from error


@router.get("/pi/task", response_model=PiTask, dependencies=[Depends(updater)])
async def task(core: Core = Depends(get_core)) -> PiTask:
    state = core.pi.visit()
    return PiTask(request_id=state.request_id if state.pending else None, action=state.pending)


@router.post("/pi/report", response_model=PiTask, dependencies=[Depends(updater)])
async def report(body: PiReport, core: Core = Depends(get_core)) -> PiTask:
    state = core.pi.report(body)
    return PiTask(request_id=state.request_id if state.pending else None, action=state.pending)
