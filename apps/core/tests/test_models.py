"""Model selection through Hermes."""

import httpx
import pytest
from sunny_os_core.hermes.real import RealHermes
from sunny_os_core.schemas import ModelChoice

CHOICE = {"profile": "default", "provider": "sample-cloud", "model": "sample-small"}


def test_list_pick_and_confirm(client, tokens):
    web = tokens("web")
    found = client.get("/api/models", headers=web).json()
    assert found["model"] == "sample-large" and "default" in found["profiles"]
    assert client.put("/api/models/default", json=CHOICE, headers=web).json()["applied"]
    assert client.get("/api/models", headers=web).json()["model"] == "sample-small"
    dear = {**CHOICE, "model": "sample-expensive"}
    asked = client.put("/api/chats/c-1/model", json=dear, headers=web).json()
    assert asked["applied"] is False and asked["confirm_message"]
    yes = client.put("/api/chats/c-1/model", json={**dear, "confirm": True}, headers=web)
    assert yes.json()["applied"]
    assert client.get("/api/chats/c-1", headers=web).json()["model"] == "sample-expensive"


@pytest.mark.parametrize("model", ["a b", "--global", "x --global", "", "x" * 201])
def test_a_name_cannot_carry_flags(client, tokens, model):
    body = {**CHOICE, "model": model}
    response = client.put("/api/chats/c-1/model", json=body, headers=tokens("web"))
    assert response.status_code == 422


def test_who_may_change_models(client, tokens):
    for preset in ("kiosk", "phone"):
        device = tokens(preset)
        assert client.get("/api/models", headers=device).status_code == 403
        assert client.put("/api/models/default", json=CHOICE, headers=device).status_code == 403
        response = client.put("/api/chats/c-1/model", json=CHOICE, headers=device)
        assert response.status_code == 403


async def test_real_hermes_calls(clock, monkeypatch):
    seen = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path == "/api/model/options":
            rows = [{"slug": "a", "name": "A", "models": ["m1"], "is_current": True}]
            return httpx.Response(200, json={"providers": rows, "model": "m1", "provider": "a"})
        return httpx.Response(200, json={"ok": True})

    http = httpx.AsyncClient(base_url="http://hermes.test", transport=httpx.MockTransport(answer))
    hermes = RealHermes("http://hermes.test", "t" * 32, ["default"], clock, http)
    options = await hermes.model_options("default")
    assert options.providers[0].models == ["m1"] and "refresh" not in seen[0].url.params
    choice = ModelChoice(profile="default", provider="a", model="m1")
    assert (await hermes.set_default_model(choice)).applied
    assert b'"scope":"main"' in seen[-1].content.replace(b" ", b"")

    calls = []

    async def live(profile, chat_id):
        return "live-1"

    async def rpc(method, params, wait=30):
        calls.append((method, params))
        return {"key": "model", "value": "m1"}

    monkeypatch.setattr(hermes, "_live", live)
    monkeypatch.setattr(hermes, "rpc", rpc)
    hermes._connected.set()  # a dashboard's ready frame has arrived
    assert (await hermes.set_chat_model("c", choice)).applied
    [(method, params)] = calls
    assert method == "config.set" and params["value"] == "m1 --provider a --session"
