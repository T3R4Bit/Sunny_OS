"""Integrations and notifications.

None of these routes opts in to the kiosk.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from ..auth import Device
from ..schemas import (
    CapabilityList,
    NotifyOverview,
    NotifyRoutes,
    NotifyTest,
    NotifyTestResult,
)
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["alerts"])
read = require("read")
admin = require("admin")


# ── capabilities ──────────────────────────────────────────────────────────────


@router.get("/capabilities", response_model=CapabilityList, dependencies=[Depends(read)])
def capabilities(core: Core = Depends(get_core)) -> CapabilityList:
    return CapabilityList(items=core.capabilities.list())


@router.post("/capabilities/check", response_model=CapabilityList)
async def check_capabilities(
    device: Device = Depends(admin), core: Core = Depends(get_core)
) -> CapabilityList:
    if not core.check_limit.allow(device.id):
        raise HTTPException(429, "checked too often; wait a minute")
    await core.capabilities.check()
    return CapabilityList(items=core.capabilities.list())


# ── notifications ─────────────────────────────────────────────────────────────


@router.get("/notify", response_model=NotifyOverview, dependencies=[Depends(read)])
def notify_overview(core: Core = Depends(get_core)) -> NotifyOverview:
    return NotifyOverview(
        routes=core.notifier.routes(),
        channels=core.notifier.channel_list(),
        deliveries=core.notifier.history(),
    )


@router.put("/notify/routes", response_model=NotifyOverview, dependencies=[Depends(admin)])
def notify_routes(body: NotifyRoutes, core: Core = Depends(get_core)) -> NotifyOverview:
    try:
        core.notifier.set_routes(body)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return notify_overview(core)


@router.post("/notify/test", response_model=NotifyTestResult)
async def notify_test(
    body: NotifyTest, device: Device = Depends(admin), core: Core = Depends(get_core)
) -> NotifyTestResult:
    """The owner pressed the button, so it goes now, even while SLEEPING."""
    if not core.test_limit.allow(device.id):
        raise HTTPException(429, "too many tests; wait a minute")
    ids = core.notifier.notify(
        body.tier,
        "Sunny OS test",
        f"Test of the {body.tier} tier.",
        "test",
        bypass_sleep=True,
    )
    await core.notifier.deliver_due()
    return NotifyTestResult(deliveries=core.notifier.get(ids))
