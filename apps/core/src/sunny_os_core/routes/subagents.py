"""Hermes subagents: what is running, and stopping or redirecting it."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ..schemas import (
    DelegationPause,
    Ok,
    RedirectResult,
    SubagentOutput,
    SubagentRedirect,
    SubagentsData,
)
from .deps import Core, get_core, require
from .workspace import hermes_call

router = APIRouter(prefix="/api/subagents", tags=["subagents"])
read = require("read")
chat = require("chat")


@router.get("", response_model=SubagentsData, dependencies=[Depends(read)])
async def subagents(core: Core = Depends(get_core)) -> SubagentsData:
    return await hermes_call(core.hermes.subagents())


@router.post("/pause", response_model=DelegationPause, dependencies=[Depends(chat)])
async def pause(body: DelegationPause, core: Core = Depends(get_core)) -> DelegationPause:
    return DelegationPause(paused=await hermes_call(core.hermes.pause_delegation(body.paused)))


@router.get("/{subagent_id}/output", response_model=SubagentOutput, dependencies=[Depends(chat)])
async def output(subagent_id: str, core: Core = Depends(get_core)) -> SubagentOutput:
    return await hermes_call(core.hermes.subagent_output(subagent_id))


@router.post("/{subagent_id}/stop", response_model=Ok, dependencies=[Depends(chat)])
async def stop(subagent_id: str, core: Core = Depends(get_core)) -> Ok:
    await hermes_call(core.hermes.stop_subagent(subagent_id))
    return Ok()


@router.post("/{subagent_id}/redirect", response_model=RedirectResult, dependencies=[Depends(chat)])
async def redirect(
    subagent_id: str, body: SubagentRedirect, core: Core = Depends(get_core)
) -> RedirectResult:
    status = await hermes_call(core.hermes.redirect_subagent(subagent_id, body.text))
    return RedirectResult(status=status)  # type: ignore[arg-type]
