"""Integrations.

None of these routes opts in to the kiosk.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from ..auth import Device
from ..schemas import (
    CapabilityList,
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
