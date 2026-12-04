"""The single WebSocket each client holds."""

from __future__ import annotations

import asyncio
import contextlib

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import ValidationError

from ..schemas import WsClientMessage
from .deps import authenticate, same_origin

router = APIRouter()
REVOKE_CHECK_SECONDS = 15


@router.websocket("/api/ws")
async def socket(ws: WebSocket) -> None:
    core = ws.app.state.core
    try:
        device = authenticate(ws, check_origin=False)
    except HTTPException:
        await ws.close(code=4401)
        return
    uses_cookie = "authorization" not in ws.headers
    if uses_cookie and not same_origin(ws):
        await ws.close(code=4403)
        return
    if "read" not in device.scopes:
        await ws.close(code=4403)
        return
    await ws.accept()
    scopes = device.data_scopes
    subscriber = core.bus.subscribe(scopes)
    snapshot = {
        "widgets": {k: v.model_dump(mode="json") for k, v in core.widgets.visible(scopes).items()},
        "sleep": core.sleep.state().model_dump(mode="json"),
    }
    await ws.send_json(core.bus.envelope("snapshot", snapshot))

    async def outbound() -> None:
        while not subscriber.dropped:
            try:
                message = await asyncio.wait_for(subscriber.queue.get(), REVOKE_CHECK_SECONDS)
            except TimeoutError:
                message = None
            if not core.auth.active(device.id):
                await ws.close(code=4401)
                return
            if message:
                await ws.send_json(message)
        await ws.close(code=1013)

    async def inbound() -> None:
        while True:
            try:
                message = WsClientMessage.model_validate_json(await ws.receive_text())
            except ValidationError:
                continue
            if message.type == "ping":
                await ws.send_json(core.bus.envelope("pong", None))
            elif message.type == "watch_chat" and message.session_id and "chat" in scopes:
                subscriber.chats.add(message.session_id)
            elif message.type == "unwatch_chat" and message.session_id:
                subscriber.chats.discard(message.session_id)
            elif message.type == "activity" and core.activity_limit.allow(device.id):
                core.auth.touch(device.id)
                if device.is_kiosk or message.kind == "touch":
                    core.sleep.signal("pi_touch", "touch", device.id)
                else:
                    kind = "chat" if message.kind == "chat" else "app"
                    core.sleep.signal("activity", kind, device.id)

    tasks = [asyncio.create_task(outbound()), asyncio.create_task(inbound())]
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            with contextlib.suppress(WebSocketDisconnect, RuntimeError):
                task.result()
    finally:
        # No await here: the handler may itself be cancelled while it closes down.
        core.bus.unsubscribe(subscriber)
        for task in tasks:
            task.cancel()
