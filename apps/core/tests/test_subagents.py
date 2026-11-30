"""Subagent routes and what the adapter sends Hermes."""

import pytest
from sunny_os_core.clock import Clock
from sunny_os_core.hermes.base import HermesUnavailable
from sunny_os_core.hermes.real import RealHermes

ROUTES = [
    ("GET", "/api/subagents", None),
    ("POST", "/api/subagents/pause", {"paused": True}),
    ("GET", "/api/subagents/sa-fx-1/output", None),
    ("POST", "/api/subagents/sa-fx-1/stop", None),
    ("POST", "/api/subagents/sa-fx-1/redirect", {"text": "go on"}),
]


@pytest.mark.parametrize(("method", "path", "body"), ROUTES)
def test_closed_to_strangers_and_the_kiosk(client, tokens, method, path, body):
    assert client.request(method, path, json=body).status_code == 401
    refused = client.request(method, path, json=body, headers=tokens("kiosk"))
    assert refused.status_code == 403


def test_list_redirect_pause_and_stop(client, tokens):
    web = tokens("web")
    listed = client.get("/api/subagents", headers=web).json()
    assert [c["id"] for c in listed["subagents"]] == ["sa-fx-1", "sa-fx-2"]
    sent = client.post("/api/subagents/sa-fx-1/redirect", json={"text": "go on"}, headers=web)
    assert sent.json() == {"status": "queued"}
    paused = client.post("/api/subagents/pause", json={"paused": True}, headers=web)
    assert paused.json() == {"paused": True}
    assert client.post("/api/subagents/sa-fx-1/stop", headers=web).status_code == 200
    assert client.post("/api/subagents/sa-fx-1/stop", headers=web).status_code == 404


async def test_controls_name_the_session_that_owns_the_child():
    adapter = RealHermes("http://hermes.test", "token", ["default"], Clock())
    adapter._meta("a").stored_id = "stored-a"
    adapter._meta("gone")
    calls: list[tuple[str, dict]] = []

    async def rpc(method, params=None, **_):
        calls.append((method, params))
        if method == "delegation.status":
            active = [{"subagent_id": "mine", "goal": "g"}, {"subagent_id": "elsewhere"}]
            return {"active": active, "paused": False, "max_concurrent_children": 10}
        if method == "subagent.list":
            if params["session_id"] == "gone":
                raise HermesUnavailable("session not found")
            row = {"subagent_id": "mine", "accepting_steer": True, "status": "running"}
            return {"subagents": [row]}
        if method == "subagent.interrupt":
            return {"found": True}
        return {"status": "queued"}

    adapter.rpc = rpc
    data = await adapter.subagents()
    seen = {c.id: (c.controllable, c.can_redirect, c.session_id) for c in data.subagents}
    assert seen == {"mine": (True, True, "stored-a"), "elsewhere": (False, False, None)}
    assert data.max_concurrent == 10

    await adapter.stop_subagent("mine")
    assert calls[-1] == ("subagent.interrupt", {"session_id": "a", "subagent_id": "mine"})
    assert await adapter.redirect_subagent("mine", "go on") == "queued"
    assert calls[-1][1] == {"session_id": "a", "subagent_id": "mine", "text": "go on"}
    with pytest.raises(KeyError):
        await adapter.stop_subagent("elsewhere")
    await adapter.http.aclose()
