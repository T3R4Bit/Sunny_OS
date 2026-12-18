"""The owner's devices and logins. Closed to the kiosk and to keys; a change needs ``admin``."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from ..machines import MachineRefused
from ..schemas import (
    LocalNetworks,
    LocalNetworksIn,
    Machine,
    MachineImport,
    MachineImportIn,
    MachineIn,
    MachineList,
    MachineShare,
    Ok,
)
from .deps import Core, get_core, require

router = APIRouter(prefix="/api/machines", tags=["machines"])
read = Depends(require("chat"))
admin = Depends(require("admin"))


@router.get("", response_model=MachineList, dependencies=[read])
async def machines(core: Core = Depends(get_core)) -> MachineList:
    return MachineList(
        machines=core.machines.all(),
        networks=core.machines.networks(),
        share=core.machine_shares.status(),
    )


@router.post("", response_model=Machine, dependencies=[admin])
async def add_machine(body: MachineIn, core: Core = Depends(get_core)) -> Machine:
    try:
        return core.machines.add(body)
    except MachineRefused as error:
        raise HTTPException(422, str(error)) from error


@router.post("/import", response_model=MachineImport, dependencies=[admin])
async def import_machines(body: MachineImportIn, core: Core = Depends(get_core)) -> MachineImport:
    """The pasted text is read once and not kept."""
    try:
        found = core.machines.import_text(body.text)
    except MachineRefused as error:
        raise HTTPException(422, str(error)) from error
    return found


@router.post("/share", response_model=MachineShare, dependencies=[admin])
async def share_machines(core: Core = Depends(get_core)) -> MachineShare:
    """Send Sunny the list now. Core also does this by itself soon after a change."""
    return await core.machine_shares.send()


@router.put("/networks", response_model=LocalNetworks, dependencies=[admin])
async def set_networks(body: LocalNetworksIn, core: Core = Depends(get_core)) -> LocalNetworks:
    """Replaces the whole list. Devices on a network that is taken out are left on none."""
    try:
        return LocalNetworks(networks=core.machines.set_networks(body.networks))
    except MachineRefused as error:
        raise HTTPException(422, str(error)) from error


@router.put("/{machine_id}", response_model=Ok, dependencies=[admin])
async def update_machine(machine_id: str, body: MachineIn, core: Core = Depends(get_core)) -> Ok:
    try:
        found = core.machines.update(machine_id, body)
    except MachineRefused as error:
        raise HTTPException(422, str(error)) from error
    if not found:
        raise HTTPException(404, "no such device")
    return Ok()


@router.delete("/{machine_id}", response_model=Ok, dependencies=[admin])
async def delete_machine(machine_id: str, core: Core = Depends(get_core)) -> Ok:
    if not core.machines.delete(machine_id):
        raise HTTPException(404, "no such device")
    return Ok()
