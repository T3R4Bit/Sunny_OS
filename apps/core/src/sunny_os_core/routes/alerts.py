"""Integrations, notifications, and the alarms and reminders list.

None of these routes opts in to the kiosk.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException

from ..auth import Device
from ..reminders.parse import ParseError, parse_when
from ..reminders.service import ReminderError
from ..schemas import (
    CapabilityList,
    NotifyOverview,
    NotifyRoutes,
    NotifyTest,
    NotifyTestResult,
    Ok,
    ParsedWhen,
    Reminder,
    ReminderCreate,
    ReminderList,
    ReminderPatch,
    Snooze,
    WhenText,
)
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["alerts"])
read = require("read")
write = require("chat")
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


# ── alarms and reminders ──────────────────────────────────────────────────────


def _instant(text: str) -> datetime:
    try:
        return datetime.fromisoformat(text)
    except ValueError as error:
        raise HTTPException(422, "due_at must be an ISO 8601 time") from error


def _change[T](work: Callable[[], T]) -> T:
    try:
        return work()
    except KeyError as error:
        raise HTTPException(404, "no such reminder") from error
    except ReminderError as error:
        raise HTTPException(422, str(error)) from error


# These are async so that every write to the database happens on the event loop, in turn with
# the scheduler that fires reminders.


@router.get("/reminders", response_model=ReminderList, dependencies=[Depends(read)])
async def reminders(core: Core = Depends(get_core)) -> ReminderList:
    return core.reminders.lists()


@router.post("/reminders/parse", response_model=ParsedWhen, dependencies=[Depends(write)])
async def parse(body: WhenText, core: Core = Depends(get_core)) -> ParsedWhen:
    try:
        found = parse_when(body.text, core.clock.now())
    except ParseError as error:
        return ParsedWhen(ok=False, error=str(error))
    return ParsedWhen(
        ok=True, due_at=found.when.isoformat(timespec="seconds"), notes=list(found.notes)
    )


@router.post("/reminders", response_model=Reminder, dependencies=[Depends(write)])
async def create(body: ReminderCreate, core: Core = Depends(get_core)) -> Reminder:
    due = _instant(body.due_at)
    return _change(lambda: core.reminders.create(body.kind, body.title, due, body.phrase))


@router.patch("/reminders/{reminder_id}", response_model=Reminder, dependencies=[Depends(write)])
async def update(reminder_id: str, body: ReminderPatch, core: Core = Depends(get_core)) -> Reminder:
    due = _instant(body.due_at) if body.due_at is not None else None
    return _change(
        lambda: core.reminders.update(
            reminder_id, kind=body.kind, title=body.title, due=due, phrase=body.phrase
        )
    )


@router.post(
    "/reminders/{reminder_id}/snooze", response_model=Reminder, dependencies=[Depends(write)]
)
async def snooze(reminder_id: str, body: Snooze, core: Core = Depends(get_core)) -> Reminder:
    return _change(lambda: core.reminders.snooze(reminder_id, body.minutes))


@router.post(
    "/reminders/{reminder_id}/complete", response_model=Reminder, dependencies=[Depends(write)]
)
async def complete(reminder_id: str, core: Core = Depends(get_core)) -> Reminder:
    return _change(lambda: core.reminders.complete(reminder_id))


@router.delete("/reminders/{reminder_id}", response_model=Ok, dependencies=[Depends(write)])
async def delete(reminder_id: str, core: Core = Depends(get_core)) -> Ok:
    _change(lambda: core.reminders.delete(reminder_id))
    return Ok()
