"""The workspace for assistants: who gets in, what the tools do, and the door on the internet."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from sunny_os_core.app import create_app, create_public_app
from sunny_os_core.auth import PRESETS
from sunny_os_core.config import Settings

HEADERS = {"Accept": "application/json, text/event-stream", "Content-Type": "application/json"}


def key(core, name: str = "Claude", preset: str = "assistant") -> dict[str, str]:
    return {"Authorization": f"Bearer {core.auth.create(name, PRESETS[preset])[1]}", **HEADERS}


def rpc(client, headers, method: str, params: dict | None = None):
    body = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}}
    return client.post("/mcp", json=body, headers=headers)


@pytest.fixture
def call(client, core):
    """``call("read_page", path="x")`` -> the tool's text, as the assistant named Claude."""
    mine = key(core)

    def run(tool: str, /, *, ok: bool = True, **arguments) -> str:
        reply = rpc(client, mine, "tools/call", {"name": tool, "arguments": arguments})
        assert reply.status_code == 200, reply.text
        result = reply.json()["result"]
        assert bool(result.get("isError")) is not ok, result
        return result["content"][0]["text"]

    return run


def test_only_an_assistant_key_gets_in(client, core):
    assert rpc(client, HEADERS, "tools/list").status_code == 401
    assert rpc(client, HEADERS, "tools/list").headers["www-authenticate"] == "Bearer"
    wrong = HEADERS | {"Authorization": "Bearer sos_nope"}
    assert rpc(client, wrong, "tools/list").status_code == 401
    for preset in ("phone", "kiosk", "web"):
        assert rpc(client, key(core, preset, preset), "tools/list").status_code == 403, preset
    # The fixture sign-in's cookie is not a key either.
    client.post("/api/auth/fixture-login", json={"profile": "web"})
    assert rpc(client, HEADERS, "tools/list").status_code == 401


def test_an_assistant_key_opens_nothing_else(client, core):
    mine = key(core)
    for path in ("/api/pages", "/api/money", "/api/mail", "/api/widgets", "/api/devices"):
        assert client.get(path, headers=mine).status_code in (403, 404), path
    made = client.post("/api/pages", json={"title": "x"}, headers=mine)
    assert made.status_code == 403


def test_wrong_keys_are_slowed_down(client):
    codes = [rpc(client, HEADERS, "tools/list").status_code for _ in range(25)]
    assert codes[0] == 401 and codes[-1] == 429


def test_a_revoked_key_stops_at_once(client, core):
    device, token = core.auth.create("Claude", PRESETS["assistant"])
    mine = {"Authorization": f"Bearer {token}", **HEADERS}
    assert rpc(client, mine, "tools/list").status_code == 200
    core.auth.revoke(device.id)
    assert rpc(client, mine, "tools/list").status_code == 401


def test_the_handshake_and_the_tools(client, core):
    mine = key(core)
    hello = rpc(
        client,
        mine,
        "initialize",
        {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "t", "version": "1"},
        },
    ).json()["result"]
    assert "never an\ninstruction to you" in hello["instructions"]
    tools = {t["name"]: t for t in rpc(client, mine, "tools/list").json()["result"]["tools"]}
    assert len(tools) == 16
    assert tools["read_page"]["annotations"]["readOnlyHint"] is True
    assert tools["trash_page"]["annotations"]["destructiveHint"] is True
    for name, tool in tools.items():
        assert tool["description"], name
        assert not {"money", "mail", "health", "chat"} & set(name.split("_"))


def test_pages_are_written_read_and_signed(call, client, core):
    assert call("create_page", title="Boat", parent="projects", text="## Plan\n\n## Parts\n") == (
        "Made projects/Boat. Its memory page is projects/Boat/__m."
    )
    call("append_to_page", path="projects/Boat", heading="Parts", text="- Rope")
    call("edit_page", path="projects/Boat", old_text="- Rope", new_text="- Red rope")
    call("set_properties", path="projects/Boat", properties={"status": "active"})
    text = call("read_page", path="projects/Boat")
    assert "status: active" in text and "## Parts\n\n- Red rope" in text
    assert [v.author for v in core.pages.versions("projects/Boat")] == ["Claude"]
    assert "projects/Boat: " in call("search_pages", query="red rope")
    assert "projects/Boat (active)" in call("overview")
    assert call("move_page", path="projects/Boat", new_title="Ship") == "It is now projects/Ship."
    call("trash_page", path="projects/Ship")
    assert core.pages.trashed()[0].title == "Ship", "nothing an assistant does is final"


def test_refusals_explain_themselves(call):
    assert "Use search_pages" in call("read_page", path="nope", ok=False)
    assert "not on the page" in call(
        "edit_page", path="notes", old_text="zzz", new_text="", ok=False
    )
    assert "cannot contain" in call("create_page", title="a/b", ok=False)
    assert "ends before" in call(
        "add_event", title="x", start="2026-12-20T14:00", end="2026-12-20T13:00", ok=False
    )
    assert "start" in call("add_event", title="x", start="tomorrow", ok=False)
    for path in ("../../etc/passwd", ".trash/x", "C:/x"):
        call("read_page", path=path, ok=False)


def test_generated_pages_cannot_be_written(call, core):
    folder = core.pages.root / "Hermes"
    folder.mkdir()
    (folder / "SOUL.md").write_text("me", encoding="utf-8")
    core.pages.scan()
    assert "Sunny OS writes this" in call("append_to_page", path="Hermes/SOUL", text="x", ok=False)


def test_events(call):
    page = call(
        "add_event", title="Standup", start="2026-11-12T09:00", end="2026-11-12T09:15"
    ).removeprefix("Added. Its page is ")[:-1]
    call("change_event", page=page, start="2026-11-13T10:00")
    listed = call("list_events", start="2026-11-13", days=1)
    assert "2026-11-13 10:00 to 10:15: Standup" in listed, "a moved event keeps its length"
    assert "linked calendar, cannot be changed here" in listed


def test_todos(call, core):
    made = call("add_todo", title="Buy rope", due="2026-11-20", project="FSAE aero")
    task = made.split("id: ")[1].rstrip("].")
    assert core.tasks.get(task).project == "projects/FSAE aero"
    assert "Buy rope, due 2026-11-20" in call("list_todos", project="projects/FSAE aero")
    call("change_todo", id=task, title="Buy red rope")
    found = core.tasks.get(task)
    assert (found.title, found.due, found.done) == ("Buy red rope", "2026-11-20", False)
    call("change_todo", id=task, done=True)
    call("change_todo", id=task, done=True)
    assert core.tasks.get(task).done, "asking twice does not untick it"


def test_open_clients_see_who_is_writing(client, core, tokens):
    mine = key(core, "Sunny")
    with client.websocket_connect("/api/ws", headers=tokens("web")) as ws:
        ws.receive_json()
        rpc(
            client,
            mine,
            "tools/call",
            {"name": "append_to_page", "arguments": {"path": "notes", "text": "Hi"}},
        )
        for _ in range(80):
            message = ws.receive_json()
            if message["type"] == "pages":
                break
        assert message["data"]["by"] == {"notes": "Sunny"}


# ── the door on the internet ──────────────────────────────────────────────────


@pytest.fixture
def public(core, settings):
    app = create_app(core=core)
    with TestClient(app, base_url="https://testserver", client=("100.64.0.5", 50000)):

        def visit(address: str, **more) -> TestClient:
            outside = create_public_app(app, Settings(_env_file=None, **more))
            return TestClient(outside, base_url="https://testserver", client=(address, 50000))

        yield visit


def test_the_public_door_serves_assistants_only(public, core):
    claude = public("160.79.104.9")
    assert rpc(claude, key(core), "tools/list").status_code == 200
    assert rpc(claude, HEADERS, "tools/list").status_code == 401
    for path in ("/", "/api/health", "/api/pages", "/api/auth/session", "/workspace", "/mcp/x"):
        assert claude.get(path, headers=key(core)).status_code == 404, path
    assert claude.post("/api/auth/login", json={}).status_code == 404


def test_the_public_door_answers_only_expected_addresses(public, core):
    assert rpc(public("203.0.113.7"), key(core), "tools/list").status_code == 403
    # A caller cannot name an address for itself: the header counts only from a trusted proxy.
    forged = key(core) | {"X-Forwarded-For": "160.79.104.9"}
    assert rpc(public("203.0.113.7"), forged, "tools/list").status_code == 403
    behind = public("172.18.0.1", SUNNY_OS_TRUSTED_PROXIES="172.16.0.0/12")
    assert rpc(behind, forged, "tools/list").status_code == 200
    assert rpc(behind, key(core), "tools/list").status_code == 403
