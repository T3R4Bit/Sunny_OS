"""Questions an agent asks the owner, on both Hermes wires and through core."""

from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager

import httpx
import pytest
import websockets
from sunny_os_core.clock import Clock
from sunny_os_core.hermes.base import HermesUnavailable
from sunny_os_core.hermes.real import RealHermes
from sunny_os_core.schemas import QuestionItem


async def until(test):
    for _ in range(500):
        if found := test():
            return found
        await asyncio.sleep(0.01)
    raise AssertionError("it never happened")


@asynccontextmanager
async def stand_in(gateway: bool):
    """A Hermes that takes frames and lets the test send its own."""
    received: list[dict] = []
    sockets: list = []

    async def serve(socket):
        sockets.append(socket)
        ready = {
            "type": "gateway.ready",
            "payload": {"session_authority": True} if gateway else {},
        }
        await socket.send(json.dumps({"jsonrpc": "2.0", "method": "event", "params": ready}))
        async for raw in socket:
            frame = json.loads(raw)
            received.append(frame)
            if "method" in frame:
                row = {"id": "s1", "session_key": "c-1", "title": "Trip", "status": "waiting"}
                result = {"sessions": [row]} if frame["method"] == "session.active_list" else {}
                reply = {"jsonrpc": "2.0", "id": frame["id"], "result": result}
                await socket.send(json.dumps(reply))

    async with websockets.serve(serve, "127.0.0.1", 0) as server:
        url = f"http://127.0.0.1:{server.sockets[0].getsockname()[1]}"
        http = httpx.AsyncClient(
            base_url=url, transport=httpx.MockTransport(lambda r: httpx.Response(200, json={}))
        )
        adapter = RealHermes(url, "token", ["default"], Clock(), http)
        heard: list[tuple[str, object]] = []
        adapter.on(lambda kind, payload: heard.append((kind, payload)))
        await adapter.start()
        try:
            await until(lambda: sockets and any("method" in f for f in received))

            async def send(frame: dict) -> None:
                await sockets[0].send(json.dumps({"jsonrpc": "2.0", **frame}))

            yield adapter, send, received, heard
        finally:
            await adapter.stop()


def event(kind: str, payload: dict) -> dict:
    return {"method": "event", "params": {"type": kind, "session_id": "s1", "payload": payload}}


ASK = {
    "kind": "clarify",
    "prompt_id": "c1",
    "execution_generation": 2,
    "question": "Which folder?",
    "choices": ["src", "docs"],
    "multi_select": False,
    "timeout_s": 90,
}


async def test_a_gateway_question_becomes_a_card_and_is_answered():
    async with stand_in(gateway=True) as (hermes, send, received, heard):
        await send(event("clarify.request", ASK))
        await until(lambda: hermes._questions)
        (item,) = await hermes.questions()
        assert (item.question, item.choices, item.multi) == (
            "Which folder?",
            ["src", "docs"],
            False,
        )
        assert [p for k, p in heard if k == "question"] == [item]
        # The same question again, as a snapshot repeats it, is not a second card.
        await send(event("clarify.request", ASK))
        await asyncio.sleep(0.05)
        assert len(await hermes.questions()) == 1
        await hermes.answer_question(item.id, ["docs"])
        (sent,) = [f["params"] for f in received if f.get("method") == "clarify.respond"]
        assert sent == {
            "session_id": "s1",
            "execution_generation": 2,
            "prompt_id": "c1",
            "answer": "docs",
        }
        assert await hermes.questions() == []
        with pytest.raises(KeyError):
            await hermes.answer_question(item.id, ["src"])


async def test_several_picks_travel_as_a_list_and_none_as_a_skip():
    async with stand_in(gateway=True) as (hermes, send, received, _):
        await send(event("clarify.request", {**ASK, "multi_select": True}))
        await until(lambda: hermes._questions)
        await hermes.answer_question("c1#", ["src", "docs"])
        await send(event("clarify.request", {**ASK, "prompt_id": "c2"}))
        await until(lambda: hermes._questions)
        await hermes.answer_question("c2#", [])
        answers = [f["params"]["answer"] for f in received if f.get("method") == "clarify.respond"]
        assert answers == ['["src", "docs"]', ""]


async def test_a_question_goes_when_its_time_runs_out():
    async with stand_in(gateway=True) as (hermes, send, _, heard):
        await send(event("clarify.request", ASK))
        await until(lambda: hermes._questions)
        await send(event("clarify.settled", {"prompt_id": "c1", "execution_generation": 2}))
        await until(lambda: not hermes._questions)
        assert heard[-1] == ("changed", "questions")


async def test_a_dashboard_request_is_answered_once_all_its_questions_are():
    request = {
        "id": "r1",
        "method": "clarify",
        "params": {
            "session_id": "s1",
            "questions": [
                {"qid": "a", "question": "Which folder?", "choices": ["src", "docs"]},
                {"qid": "b", "question": "What name?"},
            ],
        },
    }
    async with stand_in(gateway=False) as (hermes, send, received, _):
        await send(request)
        await until(lambda: len(hermes._questions) == 2)

        def replies() -> list[dict]:
            return [f for f in received if f.get("id") == "r1"]

        await hermes.answer_question("r1#a", ["docs"])
        assert [q.id for q in await hermes.questions()] == ["r1#b"]
        await asyncio.sleep(0.05)
        assert not replies()
        await hermes.answer_question("r1#b", ["Trip", ""])
        (reply,) = await until(replies)
        assert reply["result"] == {
            "answers": {"a": "docs", "b": "Trip"},
            "outcome": "submitted",
        }

        await send({**request, "id": "r2"})
        await until(lambda: len(hermes._questions) == 2)
        for key in ("r2#a", "r2#b"):
            await hermes.answer_question(key, [])
        found = await until(lambda: [f for f in received if f.get("id") == "r2"])
        assert found[0]["result"] == {"outcome": "cancelled"}


async def test_the_last_answer_can_be_sent_again_after_a_lost_connection(monkeypatch):
    questions = [{"qid": "a", "question": "Which?"}, {"qid": "b", "question": "Where?"}]
    request = {"id": "r1", "method": "clarify"}
    async with stand_in(gateway=False) as (hermes, send, received, _):
        await send({**request, "params": {"session_id": "s1", "questions": questions}})
        await until(lambda: len(hermes._questions) == 2)
        await hermes.answer_question("r1#a", ["docs"])
        real_send = hermes._send

        async def lost(frame):
            raise HermesUnavailable("not connected to Hermes")

        monkeypatch.setattr(hermes, "_send", lost)
        with pytest.raises(HermesUnavailable):
            await hermes.answer_question("r1#b", ["here"])
        assert [q.id for q in await hermes.questions()] == ["r1#b"], "the card is still there"
        monkeypatch.setattr(hermes, "_send", real_send)
        await hermes.answer_question("r1#b", ["here"])
        (reply,) = await until(lambda: [f for f in received if f.get("id") == "r1"])
        assert reply["result"]["answers"] == {"a": "docs", "b": "here"}


async def test_a_dashboard_question_is_declined_while_nobody_is_there():
    async with stand_in(gateway=False) as (hermes, send, received, _):
        hermes.may_ask = lambda: False
        questions = [{"qid": "a", "question": "Which?"}]
        params = {"session_id": "s1", "questions": questions}
        await send({"id": "r1", "method": "clarify", "params": params})
        (reply,) = await until(lambda: [f for f in received if f.get("id") == "r1"])
        assert reply["error"]["code"] == 4404
        assert await hermes.questions() == []


async def test_core_shows_it_answers_it_and_keeps_it_from_the_screen(core, client, tokens):
    owner = tokens("web")
    said = {"profile": "default", "text": "Tidy this up, but ask me first"}
    client.post("/api/chats/c-1/messages", json=said, headers=owner)

    def open_questions() -> list[dict]:
        client.portal.call(core.widgets.refresh, "questions")
        widgets = client.get("/api/widgets", headers=owner).json()
        return widgets["questions"]["data"]["pending"]

    (item,) = open_questions()
    assert item["session_id"] == "c-1" and len(item["choices"]) == 2
    assert "questions" not in client.get("/api/widgets", headers=tokens("kiosk")).text
    alerts = [r["text"] for r in core.db.all("SELECT text FROM alerts")]
    assert not [a for a in alerts if item["question"] in a], "a notice never holds its words"
    reply = {"answers": ["The notes folder"]}
    path = f"/api/questions/{item['id']}"
    reader = {"Authorization": f"Bearer {core.auth.create('r', ['read'])[1]}"}
    assert client.post(path, json=reply, headers=reader).status_code == 403
    assert client.post(path, json=reply, headers=owner).status_code == 200
    assert client.post(path, json=reply, headers=owner).status_code == 404
    assert open_questions() == []


async def test_nothing_is_asked_while_the_owner_sleeps(core):
    asked: list[QuestionItem] = []
    core.hermes.on(lambda kind, payload: asked.append(payload) if kind == "question" else None)
    core.sleep.toggle("sleeping", "test")
    assert core.hermes.may_ask() is False
    await core.hermes.submit("default", "c-1", "ask me first")
    assert not asked
    core.sleep.toggle("awake", "test")
    assert core.hermes.may_ask() is True
