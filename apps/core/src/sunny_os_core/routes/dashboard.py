"""Dashboard, sleep, observer, health and settings routes."""

from __future__ import annotations

import json
import re

from fastapi import APIRouter, Depends, HTTPException, Request

from .. import __version__
from ..auth import Device
from ..hermes import HERMES_TAG
from ..schemas import (
    ActivityIn,
    Correction,
    Health,
    Layout,
    NotesStatus,
    ObserverSnapshot,
    Ok,
    Phrase,
    SettingsInfo,
    SettingsPatch,
    ShoppingInput,
    SignalAccepted,
    SignalIn,
    SleepLog,
    SleepState,
    SleepToggle,
    Stats,
    TaskInput,
    WeeklyStatus,
    WidgetState,
)
from ..sleep.service import parse_phrase
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["dashboard"])
_MAY_TOGGLE = require("read", kiosk=True, any_of=("chat", "kiosk"))
#: All a signals-only key may send: what the iPhone shortcuts send.
PHONE_SIGNALS = ("sleep_focus", "alarm", "alarm_set")
_ALARM_TIME = re.compile(r"([01][0-9]|2[0-3]):[0-5][0-9]")


def TOGGLE(request: Request) -> Device:
    """The sleep buttons. A Pi screen is limited, so its key cannot flap the state."""
    device = _MAY_TOGGLE(request)
    if device.is_kiosk and not get_core(request).toggle_limit.allow(device.id):
        raise HTTPException(429, "too many changes; wait a minute")
    return device


@router.get("/widgets", response_model=dict[str, WidgetState])
def widgets(
    device: Device = Depends(require("read", kiosk=True)), core: Core = Depends(get_core)
) -> dict[str, WidgetState]:
    return core.widgets.visible(device.data_scopes)


@router.get("/layout", response_model=Layout)
def get_layout(
    device: Device = Depends(require("read", kiosk=True)), core: Core = Depends(get_core)
) -> Layout:
    row = core.db.one(
        "SELECT body FROM layouts WHERE device_id = ? AND name = 'dashboard'",
        (device.layout_key,),
    )
    if not row and device.layout_id:
        # A first password sign-in takes over the layout last used with a device token.
        row = core.db.one(
            "SELECT l.body FROM layouts l JOIN devices d ON d.id = l.device_id "
            "WHERE l.name = 'dashboard' ORDER BY d.last_seen DESC LIMIT 1"
        )
    return Layout(**json.loads(row["body"])) if row else Layout(items=[])


@router.put("/layout", response_model=Layout)
def put_layout(
    body: Layout,
    device: Device = Depends(require("read")),
    core: Core = Depends(get_core),
) -> Layout:
    if len(body.items) > 40:
        raise HTTPException(422, "too many widgets")
    core.db.run(
        "INSERT INTO layouts (device_id, name, body) VALUES (?, 'dashboard', ?) "
        "ON CONFLICT(device_id, name) DO UPDATE SET body = excluded.body",
        (device.layout_key, body.model_dump_json()),
    )
    return body


def _due(body: TaskInput) -> str | None:
    return body.due.isoformat() if body.due else None


@router.post("/tasks", response_model=Ok, dependencies=[Depends(require("chat"))])
async def add_task(body: TaskInput, core: Core = Depends(get_core)) -> Ok:
    core.tasks.add(body.title, _due(body), project=body.project or "")
    await core.widgets.refresh("tasks")
    return Ok()


@router.put("/tasks/{task_id}", response_model=Ok, dependencies=[Depends(require("chat"))])
async def edit_task(task_id: str, body: TaskInput, core: Core = Depends(get_core)) -> Ok:
    if not core.tasks.update(task_id, body.title, _due(body), body.project):
        raise HTTPException(404, "no such task")
    await core.widgets.refresh("tasks")
    return Ok()


@router.delete("/tasks/{task_id}", response_model=Ok, dependencies=[Depends(require("chat"))])
async def delete_task(task_id: str, core: Core = Depends(get_core)) -> Ok:
    if not core.tasks.delete(task_id):
        raise HTTPException(404, "no such task")
    await core.widgets.refresh("tasks")
    return Ok()


@router.post("/tasks/{task_id}/toggle", response_model=Ok)
async def toggle_task(
    task_id: str, _: Device = Depends(require("chat")), core: Core = Depends(get_core)
) -> Ok:
    if not core.tasks.toggle(task_id):
        raise HTTPException(404, "no such task")
    await core.widgets.refresh("tasks")
    return Ok()


@router.post("/shopping", response_model=Ok, dependencies=[Depends(require("chat"))])
async def add_shopping(body: ShoppingInput, core: Core = Depends(get_core)) -> Ok:
    core.shopping.add(body.text)
    await core.widgets.refresh("shopping")
    return Ok()


@router.post("/shopping/clear", response_model=Ok, dependencies=[Depends(require("chat"))])
async def clear_shopping(core: Core = Depends(get_core)) -> Ok:
    core.shopping.clear_got()
    await core.widgets.refresh("shopping")
    return Ok()


@router.post(
    "/shopping/{item_id}/toggle", response_model=Ok, dependencies=[Depends(require("chat"))]
)
async def toggle_shopping(item_id: str, core: Core = Depends(get_core)) -> Ok:
    if not core.shopping.toggle(item_id):
        raise HTTPException(404, "no such item")
    await core.widgets.refresh("shopping")
    return Ok()


@router.delete("/shopping/{item_id}", response_model=Ok, dependencies=[Depends(require("chat"))])
async def delete_shopping(item_id: str, core: Core = Depends(get_core)) -> Ok:
    if not core.shopping.delete(item_id):
        raise HTTPException(404, "no such item")
    await core.widgets.refresh("shopping")
    return Ok()


@router.get("/stats", response_model=Stats)
async def stats(device: Device = Depends(require("read")), core: Core = Depends(get_core)) -> Stats:
    return await core.stats.build(device.data_scopes)


# ── sleep ─────────────────────────────────────────────────────────────────────


@router.get(
    "/sleep",
    response_model=SleepState,
    dependencies=[Depends(require("read", kiosk=True))],
)
def sleep_state(core: Core = Depends(get_core)) -> SleepState:
    return core.sleep.state()


@router.post("/sleep/toggle", response_model=SleepState, dependencies=[Depends(TOGGLE)])
async def sleep_toggle(body: SleepToggle, core: Core = Depends(get_core)) -> SleepState:
    core.sleep.toggle(body.state)
    return core.sleep.state()


@router.post("/sleep/phrase", response_model=SleepState, dependencies=[Depends(require("chat"))])
async def sleep_phrase(body: Phrase, core: Core = Depends(get_core)) -> SleepState:
    target, _ = parse_phrase(body.text)
    if not target:
        raise HTTPException(422, "no sleep phrase recognised")
    core.sleep.toggle(target, f"phrase: {body.text[:60]}")
    return core.sleep.state()


@router.post("/sleep/pending/cancel", response_model=SleepState, dependencies=[Depends(TOGGLE)])
async def sleep_cancel(core: Core = Depends(get_core)) -> SleepState:
    core.sleep.cancel_pending()
    return core.sleep.state()


@router.post("/sleep/pending/accept", response_model=SleepState, dependencies=[Depends(TOGGLE)])
async def sleep_accept(core: Core = Depends(get_core)) -> SleepState:
    core.sleep.accept_pending()
    return core.sleep.state()


@router.post("/signals", response_model=SignalAccepted)
async def signals(
    body: SignalIn,
    device: Device = Depends(require("signals:write")),
    core: Core = Depends(get_core),
) -> SignalAccepted:
    if not core.signal_limit.allow(device.id):
        raise HTTPException(429, "too many signals")
    allowed = {
        "sleep_focus": {"on", "off"},
        "alarm": {"stopped", "snoozed"},
        "desktop": {"idle", "active", "lock", "unlock", "sleep", "resume"},
        "manual": {"awake", "sleeping", "cant_sleep"},
        "activity": {"app", "chat"},
        "pi_touch": {"touch"},
    }
    value = body.value.strip().lower()
    if "read" not in device.scopes and body.kind not in PHONE_SIGNALS:
        raise HTTPException(403, f"this key may only send: {', '.join(PHONE_SIGNALS)}")
    if body.kind == "alarm_set":
        if value and not _ALARM_TIME.fullmatch(value):
            raise HTTPException(422, "alarm_set takes HH:MM")
    elif value not in allowed[body.kind]:
        raise HTTPException(422, f"{body.kind} accepts: {', '.join(sorted(allowed[body.kind]))}")
    core.sleep.signal(body.kind, value, device.id)
    return SignalAccepted(state=core.sleep.state().state)


@router.post("/activity", response_model=Ok)
async def activity(
    body: ActivityIn,
    device: Device = Depends(require("read", kiosk=True)),
    core: Core = Depends(get_core),
) -> Ok:
    if not core.activity_limit.allow(device.id):
        raise HTTPException(429, "too much activity")
    if device.is_kiosk or body.kind == "touch":
        core.sleep.signal("pi_touch", "touch", device.id)
    else:
        core.sleep.signal("activity", body.kind, device.id)
    return Ok()


@router.get("/sleep/log", response_model=SleepLog, dependencies=[Depends(require("read"))])
def sleep_log(core: Core = Depends(get_core)) -> SleepLog:
    return core.sleep.log()


@router.post(
    "/sleep/log/{transition_id}/correct",
    response_model=SleepLog,
    dependencies=[Depends(require("chat"))],
)
def sleep_correct(transition_id: int, body: Correction, core: Core = Depends(get_core)) -> SleepLog:
    try:
        found = core.sleep.correct(transition_id, body.state, body.ts, body.note)
    except ValueError as error:
        raise HTTPException(422, "ts must be an ISO 8601 time") from error
    if not found:
        raise HTTPException(404, "no such transition")
    return core.sleep.log()


# ── Hermes notes ─────────────────────────────────────────────────────────────


@router.get("/hermes/notes", response_model=NotesStatus, dependencies=[Depends(require("admin"))])
def notes_status(core: Core = Depends(get_core)) -> NotesStatus:
    return core.notes.status()


@router.post("/hermes/notes", response_model=NotesStatus, dependencies=[Depends(require("admin"))])
async def copy_notes(core: Core = Depends(get_core)) -> NotesStatus:
    if not core.check_limit.allow("notes"):
        raise HTTPException(429, "just copied; wait a minute")
    return await core.notes.sync()


# ── weekly check ─────────────────────────────────────────────────────────────


@router.get("/weekly-check", response_model=WeeklyStatus, dependencies=[Depends(require("admin"))])
def weekly_status(core: Core = Depends(get_core)) -> WeeklyStatus:
    return WeeklyStatus(report=core.weekly.latest())


@router.post("/weekly-check", response_model=WeeklyStatus, dependencies=[Depends(require("admin"))])
async def run_weekly_check(core: Core = Depends(get_core)) -> WeeklyStatus:
    if not core.check_limit.allow("weekly"):
        raise HTTPException(429, "just checked; wait a minute")
    return WeeklyStatus(report=await core.weekly.run())


# ── observer, health, settings ────────────────────────────────────────────────


@router.get(
    "/observer",
    response_model=ObserverSnapshot,
    dependencies=[Depends(require("read", kiosk=True))],
)
async def observer(core: Core = Depends(get_core)) -> ObserverSnapshot:
    return await core.activity.snapshot()


@router.get("/health-data", response_model=Health, dependencies=[Depends(require("read"))])
def health(core: Core = Depends(get_core)) -> Health:
    return core.health.overview()


def _settings(core: Core) -> SettingsInfo:
    return SettingsInfo(
        version=__version__,
        fixtures=core.settings.fixtures,
        timezone=core.settings.timezone,
        hermes_tag=HERMES_TAG,
        vault_dir=str(core.settings.vault_dir),
        wake_alarm=core.db.get("sleep.wake_alarm"),
        day_budget_usd=core.settings.day_spend_budget_usd,
        night_budget_usd=core.settings.night_spend_budget_usd,
    )


@router.get("/settings", response_model=SettingsInfo, dependencies=[Depends(require("read"))])
def settings(core: Core = Depends(get_core)) -> SettingsInfo:
    return _settings(core)


@router.patch("/settings", response_model=SettingsInfo, dependencies=[Depends(require("admin"))])
def patch_settings(body: SettingsPatch, core: Core = Depends(get_core)) -> SettingsInfo:
    if body.wake_alarm is not None:
        core.db.put("sleep.wake_alarm", body.wake_alarm or None)
    return _settings(core)
