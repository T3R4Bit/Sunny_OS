from __future__ import annotations

import asyncio
from datetime import date
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException

from ..auth import Device
from ..clock import logging_day
from ..compute import QueueFull
from ..debrief.dump import DumpError
from ..hermes import HermesUnavailable
from ..pages.store import PageRefused
from ..schemas import (
    Answer,
    Card,
    CardAction,
    CheckinData,
    Debrief,
    DebriefIndex,
    DebriefRequest,
    Dump,
    DumpAnswers,
    DumpConfirm,
    DumpStart,
    FactList,
    NightRuns,
    Ok,
    ResearchTopic,
    SavedFact,
)
from ..sleep.service import parse_phrase
from ..spend import BudgetExceeded
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["debrief"])
read = require("read")
chat = require("chat")


def _filtered(debrief: Debrief, device: Device) -> Debrief:
    if "finance:read" in device.data_scopes:
        return debrief
    return debrief.model_copy(update={"sections": [s for s in debrief.sections if s.id != "money"]})


def _day(value: str | None) -> date | None:
    if value is None:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError as error:
        raise HTTPException(422, "day must be YYYY-MM-DD") from error


@router.get("/debrief/index", response_model=DebriefIndex, dependencies=[Depends(read)])
def index(core: Core = Depends(get_core)) -> DebriefIndex:
    return core.debriefs.index()


async def _produce(core: Core, mode: str, day: date | None, *, fresh: bool = False) -> Debrief:
    try:
        return await core.debriefs.generate(mode, day, fresh=fresh)
    except KeyError as error:
        raise HTTPException(404, "no debrief stored for that day") from error


@router.get("/debrief", response_model=Debrief)
async def get_debrief(
    mode: Literal["morning", "night"] | None = None,
    day: str | None = None,
    fresh: bool = False,
    device: Device = Depends(read),
    core: Core = Depends(get_core),
) -> Debrief:
    chosen = mode or core.debriefs.index().default_mode
    result = await _produce(core, chosen, _day(day), fresh=fresh)
    core.debriefs.opened(result.mode, date.fromisoformat(result.day))
    return _filtered(result, device)


@router.post("/debrief/request", response_model=Debrief)
async def request_debrief(
    body: DebriefRequest,
    device: Device = Depends(chat),
    core: Core = Depends(get_core),
) -> Debrief:
    """An explicit request wins: "good morning" at 2 a.m. returns the morning debrief."""
    mode: str | None = body.mode
    if body.phrase:
        state, spoken = parse_phrase(body.phrase)
        if state:
            core.sleep.toggle(state, f"phrase: {body.phrase[:60]}")
        mode = spoken or mode
    chosen = mode or core.debriefs.index().default_mode
    result = await _produce(core, chosen, _day(body.day))
    core.debriefs.opened(result.mode, date.fromisoformat(result.day))
    return _filtered(result, device)


@router.post("/debrief/cards/{card_id}/action", response_model=Card, dependencies=[Depends(chat)])
async def card_action(card_id: str, body: CardAction, core: Core = Depends(get_core)) -> Card:
    try:
        # Approving a block writes an event page, so this waits on the disk.
        return await asyncio.to_thread(core.debriefs.act, card_id, body.action)
    except KeyError as error:
        raise HTTPException(404, "no such card") from error
    except PageRefused as error:
        raise HTTPException(409, str(error)) from error
    finally:
        core.announce_pages()


@router.get("/checkin", response_model=CheckinData, dependencies=[Depends(read)])
def checkin(core: Core = Depends(get_core)) -> CheckinData:
    return core.checkins.data()


@router.put("/checkin/{question_id}", response_model=CheckinData, dependencies=[Depends(chat)])
def answer(question_id: str, body: Answer, core: Core = Depends(get_core)) -> CheckinData:
    try:
        return core.checkins.answer(question_id, body.value)
    except KeyError as error:
        raise HTTPException(404, "no such question") from error
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@router.delete("/checkin/{question_id}", response_model=CheckinData, dependencies=[Depends(chat)])
def clear_answer(question_id: str, core: Core = Depends(get_core)) -> CheckinData:
    return core.checkins.clear(question_id)


async def _dump(work) -> Dump:
    try:
        return await work
    except KeyError as error:
        raise HTTPException(404, "no such dump") from error
    except DumpError as error:
        raise HTTPException(409, str(error)) from error
    except (BudgetExceeded, QueueFull) as error:
        raise HTTPException(429, str(error)) from error
    except HermesUnavailable as error:
        raise HTTPException(502, f"Hermes unavailable: {error}") from error


@router.post("/dump", response_model=Dump, dependencies=[Depends(chat)])
async def start_dump(body: DumpStart, core: Core = Depends(get_core)) -> Dump:
    core.sleep.signal("activity", "chat")
    return await _dump(core.dumps.start(body.text))


@router.post("/dump/{dump_id}/answers", response_model=Dump, dependencies=[Depends(chat)])
async def dump_answers(dump_id: str, body: DumpAnswers, core: Core = Depends(get_core)) -> Dump:
    return await _dump(core.dumps.answer(dump_id, body.answers))


@router.post("/dump/{dump_id}/confirm", response_model=Dump, dependencies=[Depends(chat)])
async def dump_confirm(dump_id: str, body: DumpConfirm, core: Core = Depends(get_core)) -> Dump:
    async def work() -> Dump:
        result = core.dumps.confirm(dump_id, body.fact_ids, body.task_ids)
        await core.widgets.refresh("tasks")
        return result

    return await _dump(work())


@router.post("/dump/{dump_id}/discard", response_model=Dump, dependencies=[Depends(chat)])
async def dump_discard(dump_id: str, core: Core = Depends(get_core)) -> Dump:
    async def work() -> Dump:
        return core.dumps.discard(dump_id)

    return await _dump(work())


@router.get("/facts", response_model=FactList, dependencies=[Depends(chat)])
def saved_facts(core: Core = Depends(get_core)) -> FactList:
    """Facts Sunny keeps, newest first. Proposals and dismissed ones are left out."""
    rows = core.db.all(
        "SELECT id, day, text, kind, created_at FROM facts WHERE status = 'filed' "
        "ORDER BY created_at DESC LIMIT 200"
    )
    return FactList(facts=[SavedFact(**dict(row)) for row in rows])


@router.get("/night", response_model=NightRuns, dependencies=[Depends(read)])
def night_runs(core: Core = Depends(get_core)) -> NightRuns:
    return core.night.runs()


@router.post("/night/run", response_model=Debrief)
async def run_night(device: Device = Depends(chat), core: Core = Depends(get_core)) -> Debrief:
    """Offered by the morning debrief when sleep mode never started."""
    await core.night.run(forced=True)
    result = await core.debriefs.generate("morning", logging_day(core.clock.now()), fresh=True)
    return _filtered(result, device)


@router.post("/research", response_model=Ok, dependencies=[Depends(chat)])
def queue_research(body: ResearchTopic, core: Core = Depends(get_core)) -> Ok:
    core.night.queue_research(body.topic, body.urls)
    return Ok()
