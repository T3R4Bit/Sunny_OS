"""The real adapter against a small local gateway that speaks the documented frames."""

import asyncio
import json

import httpx
import pytest
import websockets
from sunny_os_core.clock import Clock
from sunny_os_core.hermes.base import HermesUnavailable
from sunny_os_core.hermes.events import SessionMeta, normalize
from sunny_os_core.hermes.real import HermesRefused, RealHermes
from sunny_os_core.schemas import ModelChoice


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
    adapter._connected.set()  # as after the ready frame, so wire choices need not wait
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


async def test_a_gateway_that_owns_sessions_is_spoken_to_in_its_own_wire(monkeypatch):
    """Hermes 1.0: the dashboard relays /api/ws to the gateway, whose ready frame says so."""
    received: list[dict] = []
    resumed = asyncio.Event()
    prompt = {
        "kind": "approval",
        "prompt_id": "p1",
        "execution_generation": 4,
        "command": "rm -rf build",
        "description": "",
        "choices": ["once", "deny"],
    }
    open_prompts = [prompt]

    async def gateway(socket):
        async def send(frame):
            await socket.send(json.dumps(frame))

        def event(kind, payload):
            params = {"type": kind, "session_id": "s1", "payload": payload}
            return {"jsonrpc": "2.0", "method": "event", "params": params}

        ready = {"type": "gateway.ready", "payload": {"session_authority": True}}
        await send({"jsonrpc": "2.0", "method": "event", "params": ready})
        async for raw in socket:
            frame = json.loads(raw)
            received.append(frame)
            method = frame.get("method")
            reply = {"jsonrpc": "2.0", "id": frame.get("id")}
            if method == "session.active_list":
                # Listed first: a session core may not open must not hide the ones after it.
                hidden = {"id": "s0", "session_key": "s0", "status": "working"}
                row = {"id": "s1", "session_key": "s1", "status": "waiting"}
                await send({**reply, "result": {"sessions": [hidden, row]}})
            elif method == "session.resume" and frame["params"]["session_id"] == "s0":
                refusal = {"code": 4001, "message": "permission_denied"}
                refusal["data"] = {"reason": "permission_denied"}
                await send({**reply, "error": refusal})
            elif method == "session.resume":
                snapshot = {
                    "session_id": "s1",
                    "stored_session_id": "s1",
                    "revision": 3,
                    "execution_generation": 4,
                    "running": True,
                    "prompts": list(open_prompts),
                }
                await send({**reply, "result": snapshot})
                resumed.set()
            elif method == "approval.respond":
                open_prompts[:] = [{**prompt, "prompt_id": "p2"}]
                await send({**reply, "result": {"status": "resolved", "prompt_id": "p1"}})
                await send(event("approval.settled", {"prompt_id": "p1"}))
                await send(event("approval.request", open_prompts[0]))
            elif method == "session.interrupt":
                # The turn ended meanwhile: its approval settles and the stop is stale.
                await send(event("approval.settled", {"prompt_id": "p2"}))
                refusal = {"code": 4001, "message": "stale_generation"}
                refusal["data"] = {"reason": "stale_generation"}
                await send({**reply, "error": refusal})
            else:
                await send({**reply, "result": {}})

    pause = asyncio.sleep
    monkeypatch.setattr(asyncio, "sleep", lambda delay: pause(min(delay, 0.01)))
    async with websockets.serve(gateway, "127.0.0.1", 0) as server:
        url = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"
        http = httpx.AsyncClient(base_url=url, transport=httpx.MockTransport(_no_rows))
        adapter = RealHermes(url, "token", ["default"], Clock(), http)
        await adapter.start()
        try:
            await asyncio.wait_for(resumed.wait(), 5)
            for _ in range(100):
                if await adapter.approvals():
                    break
                await asyncio.sleep(0.02)
            (card,) = await adapter.approvals()
            assert (card.id, card.command, card.choices) == ("p1", "rm -rf build", ["once", "deny"])

            await adapter.respond_approval("p1", "once")
            for _ in range(100):
                if [a.id for a in await adapter.approvals()] == ["p2"]:
                    break
                await asyncio.sleep(0.02)
            assert [a.id for a in await adapter.approvals()] == ["p2"]

            await adapter.interrupt("default", "s1")
            assert await adapter.approvals() == []
            assert adapter.wire == "gateway"
        finally:
            await adapter.stop()

    sent = [(f["method"], f.get("params")) for f in received if "method" in f]
    methods = {method for method, _ in sent}
    assert "session.activate" not in methods
    resumes = [params for method, params in sent if method == "session.resume"]
    # One attach per session from the watch: a gateway settles cards itself, so no re-reads.
    assert resumes.count({"session_id": "s1", "omit_messages": True}) == 1
    assert resumes.count({"session_id": "s0", "omit_messages": True}) == 1
    answer = {"session_id": "s1", "execution_generation": 4, "prompt_id": "p1", "choice": "once"}
    assert ("approval.respond", answer) in sent
    assert ("session.interrupt", {"session_id": "s1", "execution_generation": 4}) in sent


async def test_a_gateways_questions_are_skipped_while_nobody_is_there(monkeypatch):
    """Overnight work must not sit out Hermes's clarify timeout."""
    received: list[dict] = []
    skipped = asyncio.Event()
    question = {
        "kind": "clarify",
        "prompt_id": "c1",
        "execution_generation": 2,
        "question": "Which folder?",
        "choices": ["src", "docs"],
        "multi_select": False,
        "timeout_s": 90,
    }

    async def gateway(socket):
        async def send(frame):
            await socket.send(json.dumps(frame))

        def event(kind, payload):
            params = {"type": kind, "session_id": "s1", "payload": payload}
            return {"jsonrpc": "2.0", "method": "event", "params": params}

        ready = {"type": "gateway.ready", "payload": {"session_authority": True}}
        await send({"jsonrpc": "2.0", "method": "event", "params": ready})
        async for raw in socket:
            frame = json.loads(raw)
            received.append(frame)
            method = frame.get("method")
            reply = {"jsonrpc": "2.0", "id": frame.get("id")}
            if method == "session.active_list":
                row = {"id": "s1", "session_key": "s1", "status": "waiting"}
                await send({**reply, "result": {"sessions": [row]}})
            elif method == "session.resume":
                # Asked while core was away: the snapshot lists it.
                snapshot = {
                    "session_id": "s1",
                    "stored_session_id": "s1",
                    "revision": 1,
                    "execution_generation": 2,
                    "running": True,
                    "prompts": [question],
                }
                await send({**reply, "result": snapshot})
            elif method == "clarify.respond":
                prompt_id = frame["params"]["prompt_id"]
                await send({**reply, "result": {"status": "resolved", "prompt_id": prompt_id}})
                settled = {"prompt_id": prompt_id, "execution_generation": 2}
                await send(event("clarify.settled", settled))
                if prompt_id == "c1":
                    # The turn's next question arrives as an event.
                    await send(event("clarify.request", {**question, "prompt_id": "c2"}))
                else:
                    skipped.set()
            else:
                await send({**reply, "result": {}})

    pause = asyncio.sleep
    monkeypatch.setattr(asyncio, "sleep", lambda delay: pause(min(delay, 0.01)))
    async with websockets.serve(gateway, "127.0.0.1", 0) as server:
        url = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"
        http = httpx.AsyncClient(base_url=url, transport=httpx.MockTransport(_no_rows))
        adapter = RealHermes(url, "token", ["default"], Clock(), http)
        adapter.may_ask = lambda: False
        await adapter.start()
        try:
            await asyncio.wait_for(skipped.wait(), 5)
            assert await adapter.approvals() == []
        finally:
            await adapter.stop()

    answers = [f["params"] for f in received if f.get("method") == "clarify.respond"]
    skip = {"session_id": "s1", "execution_generation": 2, "answer": ""}
    assert answers == [{**skip, "prompt_id": "c1"}, {**skip, "prompt_id": "c2"}]


async def test_the_wire_is_chosen_after_the_ready_frame():
    """A chat made while the socket is still opening is built for the wire that answers."""
    received: list[dict] = []

    async def gateway(socket):
        await asyncio.sleep(0.3)  # the chat is asked for before this frame arrives
        ready = {"type": "gateway.ready", "payload": {"session_authority": True}}
        await socket.send(json.dumps({"jsonrpc": "2.0", "method": "event", "params": ready}))
        async for raw in socket:
            frame = json.loads(raw)
            received.append(frame)
            result = {}
            if frame.get("method") == "session.create":
                result = {"session_id": "s1", "stored_session_id": "s1", "revision": 1}
            await socket.send(json.dumps({"jsonrpc": "2.0", "id": frame["id"], "result": result}))

    async with websockets.serve(gateway, "127.0.0.1", 0) as server:
        url = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"
        http = httpx.AsyncClient(base_url=url, transport=httpx.MockTransport(_no_rows))
        adapter = RealHermes(url, "token", ["default"], Clock(), http)
        await adapter.start()
        try:
            assert (await adapter.create_session("default", None, None, "req")).id == "s1"
        finally:
            await adapter.stop()

    (create,) = [f for f in received if f.get("method") == "session.create"]
    assert create["params"] == {"profile": "default", "source": "gui", "request_id": "req"}


async def test_gateway_edits_name_the_revision_and_turn_they_were_made_against():
    adapter, calls = _stand_in(_no_rows)
    adapter._canonical = True
    fences = {"revision": 5, "execution_generation": 2, "running": False}
    refusals: list[HermesRefused] = []

    async def rpc(method, params, **_):
        calls.append((method, {k: v for k, v in params.items() if v is not None}))
        if method in ("session.create", "session.resume"):
            sid = "new" if method == "session.create" else params["session_id"]
            return {"session_id": sid, "stored_session_id": sid, "prompts": [], **fences}
        if method == "session.mutate":
            if refusals:
                raise refusals.pop(0)
            if params["operation"] == "model" and "confirm" not in params["payload"]:
                return {"confirm_required": True, "confirm": "tok", "confirm_message": "Costs more"}
            return {"session_id": params["session_id"], "operation": params["operation"]}
        if method == "prompt.submit":
            return {"status": "started"}
        return {}

    def mutations():
        return [params for method, params in calls if method == "session.mutate"]

    adapter.rpc = rpc

    # Made bare, then named: a titled create would reopen a chat already holding the title.
    created = await adapter.create_session("default", "/work", "Plans", "req", "parent")
    assert created.id == "new"
    create = {"profile": "default", "cwd": "/work", "cwd_explicit": True, "source": "gui"}
    assert calls[0] == ("session.create", {**create, "request_id": "req"})
    (rename,) = mutations()
    assert (rename["operation"], rename["payload"]) == ("rename", {"title": "Plans"})
    assert rename["expected_revision"] == 5 and "expected_generation" not in rename

    # The receipt's "started" reads as the dashboard's "streaming".
    assert await adapter.submit("default", "new", "hi") == ("new", "streaming")
    method, submitted = calls[-1]
    assert method == "prompt.submit" and set(submitted) == {"session_id", "text", "submission_id"}

    # A stale fence is retried once, with the fresh values the refusal carries.
    stale = {"reason": "revision_conflict", "revision": 9, "execution_generation": 3}
    refusals.append(HermesRefused("revision_conflict", "revision_conflict", stale))
    await adapter.move_chat("default", "new", "/elsewhere")
    first, second = mutations()[-2:]
    assert (first["expected_revision"], first["expected_generation"]) == (5, 2)
    assert (second["expected_revision"], second["expected_generation"]) == (9, 3)
    assert (
        second["payload"] == {"cwd": "/elsewhere"} and second["request_id"] != first["request_id"]
    )

    # A guarded model waits for the yes; with it, the token Hermes gave is sent back.
    choice = ModelChoice(provider="openrouter", model="big")
    asked = await adapter.set_chat_model("new", choice)
    assert (asked.applied, asked.confirm_message) == (False, "Costs more")
    assert (
        await adapter.set_chat_model("new", choice.model_copy(update={"confirm": True}))
    ).applied
    assert mutations()[-1]["payload"] == {
        "model": "big",
        "provider": "openrouter",
        "confirm": "tok",
    }

    # A chat with no stored row is renamed through the gateway too.
    await adapter.update_chat("default", "new", "Renamed", None)
    assert mutations()[-1]["payload"] == {"title": "Renamed"}

    # Stop names the running turn, and an idle chat is left alone.
    before = len(calls)
    await adapter.interrupt("default", "new")
    assert [method for method, _ in calls[before:]] == ["session.resume"]
    fences["running"] = True
    await adapter.interrupt("default", "new")
    assert calls[-1] == ("session.interrupt", {"session_id": "new", "execution_generation": 2})

    # A refused name leaves the chat made, untitled.
    refusals.append(HermesRefused("admission_conflict", "admission_conflict", {"reason": "x"}))
    assert (await adapter.create_session("default", None, "Plans", "req-2")).id == "new"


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
