"""Splitting a chat into linked chats."""

import pytest
from sunny_os_core.clock import Clock
from sunny_os_core.hermes.real import RealHermes

URL = "/api/chats/c-1/split"


def body(*tasks: str, request_id: str = "request-0001") -> dict:
    return {"profile": "default", "tasks": list(tasks), "request_id": request_id}


def test_closed_to_strangers_and_the_kiosk(client, tokens):
    assert client.post(URL, json=body("one")).status_code == 401
    assert client.post(URL, json=body("one"), headers=tokens("kiosk")).status_code == 403


@pytest.mark.parametrize("tasks", [[], ["   "], ["a", "b", "c", "d", "e"], ["x" * 4001]])
def test_bad_task_lists_are_refused(client, tokens, tasks):
    sent = client.post(URL, json=body(*tasks), headers=tokens("web"))
    assert sent.status_code == 422


def test_split_links_both_ways_and_repeats_safely(client, tokens):
    web = tokens("web")
    made = client.post(URL, json=body("Compare options", " Draft reply "), headers=web)
    assert made.status_code == 200
    first, second = made.json()["children"]
    again = client.post(URL, json=body("Compare options", "Draft reply"), headers=web)
    assert again.json() == made.json()

    parent = client.get("/api/chats/c-1?profile=default", headers=web).json()
    assert [c["id"] for c in parent["children"]] == [first["id"], second["id"]]
    child = client.get(f"/api/chats/{second['id']}?profile=default", headers=web).json()
    assert child["parent"]["id"] == "c-1"
    assert child["messages"][0]["text"] == "Draft reply"

    refused = client.post(f"/api/chats/{second['id']}/split", json=body("deeper"), headers=web)
    assert refused.status_code == 409


def test_only_so_many_run_at_once(client, tokens):
    web = tokens("web")
    busy: set[str] = set()

    async def running(ids):
        return busy & ids

    client.app.state.core.hermes.running_chats = running
    made = client.post(URL, json=body("a", "b", "c"), headers=web).json()["children"]
    busy.update(c["id"] for c in made)
    full = client.post(URL, json=body("d", "e", request_id="request-0002"), headers=web)
    assert full.status_code == 409
    assert "3 running" in full.json()["detail"]
    fits = client.post(URL, json=body("d", request_id="request-0003"), headers=web)
    assert fits.status_code == 200


def test_an_empty_or_unknown_chat_cannot_be_split(client, tokens):
    web = tokens("web")
    new = client.post(
        "/api/sessions", json={"profile": "default", "request_id": "request-new1"}, headers=web
    ).json()
    empty = client.post(f"/api/chats/{new['id']}/split", json=body("a"), headers=web)
    assert empty.status_code == 409
    assert client.post("/api/chats/nope/split", json=body("a"), headers=web).status_code == 404


async def test_hermes_is_told_the_parent_only_when_there_is_one():
    adapter = RealHermes("http://hermes.test", "token", ["default"], Clock())
    calls: list[dict] = []

    async def rpc(method, params=None, **_):
        calls.append(params)
        return {"session_id": f"live-{len(calls)}", "stored_session_id": f"stored-{len(calls)}"}

    adapter.rpc = rpc
    adapter._connected.set()  # a dashboard's ready frame has arrived
    await adapter.create_session("default", None, "t", "request-0001")
    await adapter.create_session("default", "/work", "t", "request-0002", "parent-1")
    assert "parent_session_id" not in calls[0]
    assert calls[1]["parent_session_id"] == "parent-1"
    adapter._sessions["live-2"].status = "working"
    assert await adapter.running_chats({"stored-1", "stored-2"}) == {"stored-2"}
    await adapter.http.aclose()
