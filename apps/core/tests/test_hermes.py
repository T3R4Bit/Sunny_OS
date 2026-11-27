"""The real adapter against a small local gateway that speaks the documented frames."""

import asyncio
import json

import httpx
import websockets
from parhelion_core.clock import Clock
from parhelion_core.hermes.events import SessionMeta, normalize
from parhelion_core.hermes.real import RealHermes


def test_normalize_tool_events():
    meta = SessionMeta("live", "stored", project_id="p1", project="parhelion")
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
    assert replies["srq-sudo"]["error"]["code"] == -32601
    capabilities = next(f for f in received if f.get("method") == "client.capabilities")
    assert capabilities["params"] == {"server_requests": True}
    assert any(kind == "agent" and e.type == "approval" for kind, e in events)


async def test_unconfigured_hermes_degrades_without_crashing(tmp_path):
    from parhelion_core.config import Settings
    from parhelion_core.container import Core

    settings = Settings(
        _env_file=None,
        PARHELION_FIXTURES=False,
        PARHELION_DATA_DIR=tmp_path,
        PARHELION_VAULT_DIR=tmp_path / "v",
    )
    core = Core(settings)
    state = await core.widgets.refresh("agent")
    assert state.status == "error" and "HERMES_URL" in state.error
    assert (await core.widgets.refresh("weather")).status == "unconfigured"
    assert (await core.widgets.refresh("tasks")).status == "ok"
    debrief = await core.debriefs.generate("morning")
    assert next(s.label for s in debrief.sections) == "SLEEP"
    core.db.close()
