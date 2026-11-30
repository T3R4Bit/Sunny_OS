"""The real adapter against a small local gateway that speaks the documented frames."""

import asyncio
import json

import httpx
import pytest
import websockets
from sunny_os_core.clock import Clock
from sunny_os_core.hermes.base import HermesUnavailable
from sunny_os_core.hermes.events import SessionMeta, normalize
from sunny_os_core.hermes.real import RealHermes


def test_normalize_tool_events():
    meta = SessionMeta("live", "stored", project_id="p1", project="sunny-os")
    started, delta = normalize(
        meta, "tool.start", {"tool_id": "t", "name": "terminal", "context": "git commit"}, "now"
    )
    assert started[0].type == "tool_start" and started[0].node == "p1"
    assert delta.tool.status == "running" and meta.tool == "terminal"
    done, _ = normalize(
        meta,
        "tool.complete",
        {
            "tool_id": "t",
            "name": "terminal",
            "duration_s": 1.5,
            "args": {"command": "git commit -m x"},
        },
        "now",
    )
    assert [e.type for e in done] == ["tool_end", "commit"]
    assert done[0].duration_ms == 1500
    write, _ = normalize(meta, "tool.complete", {"name": "patch", "args": {"path": "a.py"}}, "now")
    assert [e.type for e in write] == ["tool_end", "file_write"]
    failed, chat = normalize(meta, "message.complete", {"status": "error", "error": "boom"}, "now")
    assert failed[0].type == "error" and chat.kind == "error"


async def test_gateway_handshake_rpc_and_approval():
    received: list[dict] = []
    approved = asyncio.Event()

    async def gateway(socket):
        assert "token=secret-token" in socket.request.path

        async def send(frame):
            await socket.send(json.dumps(frame))

        await send({"jsonrpc": "2.0", "method": "event", "params": {"type": "gateway.ready"}})
        async for raw in socket:
            frame = json.loads(raw)
            received.append(frame)
            if frame.get("method") == "client.capabilities":
                await send({"jsonrpc": "2.0", "id": frame["id"], "result": {}})
                await send(
                    {
                        "jsonrpc": "2.0",
                        "id": "srq-abc",
                        "method": "approval",
                        "params": {
                            "session_id": "s1",
                            "request_id": "r1",
                            "command": "rm -rf build",
                            "choices": ["once", "deny"],
                        },
                    }
                )
                await send({"jsonrpc": "2.0", "id": "srq-sudo", "method": "sudo", "params": {}})
            elif frame.get("method") == "llm.oneshot":
                await send({"jsonrpc": "2.0", "id": frame["id"], "result": {"text": "hi"}})
            elif frame.get("id") == "srq-abc":
                approved.set()

    async with websockets.serve(gateway, "127.0.0.1", 0) as server:
        port = server.sockets[0].getsockname()[1]

        def rest(request):
            assert request.headers["authorization"] == "Bearer secret-token"
            return httpx.Response(200, json={"version": "0.23.4"})

        url = f"http://127.0.0.1:{port}"
        http = httpx.AsyncClient(
            base_url=url,
            headers={"Authorization": "Bearer secret-token"},
            transport=httpx.MockTransport(rest),
        )
        adapter = RealHermes(url, "secret-token", ["default"], Clock(), http)
        events = []
        adapter.on(lambda kind, payload: events.append((kind, payload)))
        await adapter.start()
        try:
            assert await adapter.oneshot("do", "text") == "hi"
            assert (await adapter.status()).version == "0.23.4"
            for _ in range(100):
                if await adapter.approvals() and any(f.get("id") == "srq-sudo" for f in received):
                    break
                await asyncio.sleep(0.02)
            (item,) = await adapter.approvals()
            assert item.command == "rm -rf build" and item.choices == ["once", "deny"]
            await adapter.respond_approval(item.id, "once")
            await asyncio.wait_for(approved.wait(), 2)
            assert await adapter.approvals() == []
        finally:
            await adapter.stop()

    replies = {f["id"]: f for f in received if "method" not in f}
    assert replies["srq-abc"]["result"] == {"choice": "once"}
    assert replies["srq-sudo"]["error"]["code"] == 4404
    capabilities = next(f for f in received if f.get("method") == "client.capabilities")
    assert capabilities["params"] == {"server_requests": True}
    assert any(kind == "agent" and e.type == "approval" for kind, e in events)


async def test_profiles_hermes_lacks_are_skipped(monkeypatch):
    activated = asyncio.Event()

    async def gateway(socket):
        async def send(frame):
            await socket.send(json.dumps(frame))

        await send({"jsonrpc": "2.0", "method": "event", "params": {"type": "gateway.ready"}})
        async for raw in socket:
            frame = json.loads(raw)
            method, params = frame.get("method"), frame.get("params") or {}
            reply = {"jsonrpc": "2.0", "id": frame.get("id")}
            if params.get("profile") == "school":
                message = "Profile 'school' does not exist."
                await send({**reply, "error": {"code": 4064, "message": message}})
                continue
            result: dict = {}
            if method == "projects.tree":
                result = {"projects": [{"id": "p1", "label": "one", "sessionIds": ["stored"]}]}
            elif method == "session.active_list":
                result = {"sessions": [{"id": "live", "session_key": "stored"}]}
            elif method == "session.activate":
                activated.set()
            await send({**reply, "result": result})

    def rest(request):
        profile = request.url.params["profile"]
        if profile == "school":
            return httpx.Response(404, json={"detail": "Profile 'school' does not exist."})
        if request.url.path == "/api/sessions":
            return httpx.Response(200, json={"sessions": [{"id": "chat"}], "total": 1})
        return httpx.Response(200, json={"daily": [{"day": "2026-11-28", "sessions": 2}]})

    pause = asyncio.sleep
    monkeypatch.setattr(asyncio, "sleep", lambda delay: pause(min(delay, 0.01)))
    async with websockets.serve(gateway, "127.0.0.1", 0) as server:
        url = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"
        http = httpx.AsyncClient(base_url=url, transport=httpx.MockTransport(rest))
        # The missing profile comes first, so one failure cannot hide the ones after it.
        adapter = RealHermes(url, "token", ["school", "default"], Clock(), http)
        await adapter.start()
        try:
            await asyncio.wait_for(activated.wait(), 5)
            (live,) = await adapter.live_sessions()
            assert live.project == "one"
            assert await adapter.projects("school") == []
            assert [p.id for p in await adapter.projects("default")] == ["p1"]
            assert (await adapter.usage(7)).days[0].sessions == 2
            assert (await adapter.chats("school", "", 10, 0)).chats == []
            assert (await adapter.chats(None, "", 10, 0)).total == 1
            with pytest.raises(HermesUnavailable):
                await adapter.create_session("school", None, None, "request")
        finally:
            await adapter.stop()


def _stand_in(rest):
    """An adapter whose REST calls are answered by ``rest`` and whose RPC calls are recorded."""
    url = "http://hermes.test"
    http = httpx.AsyncClient(base_url=url, transport=httpx.MockTransport(rest))
    adapter = RealHermes(url, "token", ["default"], Clock(), http)
    calls: list[tuple[str, dict]] = []

    async def rpc(method, params, **_):
        calls.append((method, params))
        if method == "session.create":
            return {"session_id": "live", "stored_session_id": "new"}
        return {}

    adapter.rpc = rpc
    return adapter, calls


def _no_rows(request):
    if request.url.path.endswith("/mutation-snapshot"):
        return httpx.Response(200, json={"exists": False, "runtime_revision": 0})
    return httpx.Response(404, json={"detail": "Session not found"})


async def test_a_new_chat_with_no_message_opens_empty_and_can_be_named():
    adapter, calls = _stand_in(_no_rows)
    await adapter.create_session("default", None, None, "request")
    thread = await adapter.thread("default", "new")
    assert (thread.chat.id, thread.messages, thread.live_id) == ("new", [], "live")

    await adapter.update_chat("default", "new", "Plans", None)
    assert calls[-1] == ("session.title", {"session_id": "live", "title": "Plans"})
    assert (await adapter.thread("default", "new")).chat.title == "Plans"
    with pytest.raises(HermesUnavailable, match="send a message"):
        await adapter.update_chat("default", "new", None, True)

    with pytest.raises(KeyError):
        await adapter.thread("default", "gone")
    with pytest.raises(KeyError):
        await adapter.update_chat("default", "gone", "Plans", None)


async def test_renaming_names_the_revision_it_was_made_against():
    sent: list[dict] = []

    def rest(request):
        if request.url.path == "/api/sessions/stored/mutation-snapshot":
            return httpx.Response(200, json={"exists": True, "runtime_revision": 7})
        sent.append(json.loads(request.content))
        if len(sent) == 1:
            return httpx.Response(200, json={"ok": True})
        return httpx.Response(409, json={"detail": "session_busy"})

    adapter, _ = _stand_in(rest)
    await adapter.update_chat("default", "stored", "Plans", None)
    with pytest.raises(HermesUnavailable, match="HTTP 409, session_busy"):
        await adapter.update_chat("default", "stored", None, True)
    first, second = sent
    assert (first["title"], first["expected_revision"]) == ("Plans", 7)
    assert second["pinned"] is True
    assert first["request_id"] != second["request_id"]


async def test_stored_rows_and_git_flags_are_read():
    def rest(request):
        path = request.url.path
        if path.endswith("/messages"):
            rows = [
                {"id": 11, "role": "user", "content": "raw", "display_content": "shown"},
                {"id": 12, "role": "tool", "tool_name": "terminal", "content": "ok"},
            ]
            return httpx.Response(200, json={"messages": rows})
        if path == "/api/git/status":
            flags = ["staged", "unstaged", "untracked", "conflicted"]
            files = [{"path": flag, flag: True} for flag in flags]
            return httpx.Response(200, json={"branch": "main", "added": 3, "files": files})
        if path == "/api/sessions/stored":
            return httpx.Response(200, json={"id": "stored"})
        return httpx.Response(404)

    adapter, _ = _stand_in(rest)
    shown, called = (await adapter.thread("default", "stored")).messages
    assert (shown.id, shown.text) == ("11", "shown")
    assert called.tool and (called.id, called.tool.name) == ("12", "terminal")

    async def rpc(method, params, **_):
        return {"project": {"id": "p", "path": "/work"}}

    adapter.rpc = rpc
    git = (await adapter.project("default", "p")).git
    assert git and git.added == 3
    assert [(f.status, f.added) for f in git.files] == [
        ("M", None),
        ("M", None),
        ("?", None),
        ("U", None),
    ]


async def test_cards_answered_elsewhere_are_dropped():
    adapter, _ = _stand_in(_no_rows)
    sessions = [{"id": "a"}, {"id": "b"}]
    waiting = {"a": ["1"], "b": ["2"]}

    async def rpc(method, params, **_):
        if method == "session.active_list":
            return {"sessions": sessions}
        live = params["session_id"]
        return {
            "open_requests": [
                {"id": key, "method": "approval", "params": {"session_id": live}}
                for key in waiting[live]
            ]
        }

    adapter.rpc = rpc
    adapter._connected.set()
    watched: set[str] = set()
    await adapter._watch_pass(watched)
    assert [a.id for a in await adapter.approvals()] == ["1", "2"]

    waiting["a"] = []
    await adapter._watch_pass(watched)
    assert [a.id for a in await adapter.approvals()] == ["2"]

    del sessions[1]
    await adapter._watch_pass(watched)
    assert await adapter.approvals() == []
    assert watched == {"a"}


async def test_unconfigured_hermes_degrades_without_crashing(tmp_path):
    from sunny_os_core.config import Settings
    from sunny_os_core.container import Core

    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=False,
        SUNNY_OS_DATA_DIR=tmp_path,
        SUNNY_OS_VAULT_DIR=tmp_path / "v",
    )
    core = Core(settings)
    state = await core.widgets.refresh("agent")
    assert state.status == "error" and "HERMES_URL" in state.error
    assert (await core.widgets.refresh("weather")).status == "unconfigured"
    assert (await core.widgets.refresh("tasks")).status == "ok"
    debrief = await core.debriefs.generate("morning")
    assert next(s.label for s in debrief.sections) == "SLEEP"
    core.db.close()
