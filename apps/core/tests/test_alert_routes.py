"""The new routes: closed to the kiosk and the phone, writes behind the right scope."""

import pytest

READS = ["/api/capabilities", "/api/notify"]

ADMIN_WRITES = [
    ("post", "/api/capabilities/check", {}),
    ("put", "/api/notify/routes", {"info": [], "important": [], "wake": []}),
    ("post", "/api/notify/test", {"tier": "info"}),
]

ALL = [("get", path, None) for path in READS] + ADMIN_WRITES


def call(client, method, path, body, headers):
    return client.request(method, path, json=body, headers=headers)


@pytest.mark.parametrize(("method", "path", "body"), ALL)
def test_closed_to_strangers_kiosk_and_phone(client, tokens, method, path, body):
    assert call(client, method, path, body, {}).status_code == 401
    assert call(client, method, path, body, tokens("kiosk")).status_code == 403
    assert call(client, method, path, body, tokens("phone")).status_code == 403


def test_read_scope_reads_and_changes_nothing(client, core):
    _, token = core.auth.create("reader", ["read"])
    headers = {"Authorization": f"Bearer {token}"}
    for path in READS:
        assert client.get(path, headers=headers).status_code == 200, path
    for method, path, body in ADMIN_WRITES:
        assert call(client, method, path, body, headers).status_code == 403, path
    assert core.notifier.history() == []


def test_cross_origin_cookie_writes_are_refused(client):
    client.post("/api/auth/fixture-login", json={"profile": "web"})
    evil = {"origin": "https://evil.example"}
    for method, path, body in ADMIN_WRITES:
        assert call(client, method, path, body, evil).status_code == 403, path


def test_the_test_button_sends_on_fixtures_even_while_sleeping(client, tokens, core):
    web = tokens("web")
    client.post("/api/sleep/toggle", json={"state": "sleeping"}, headers=web)
    [row] = client.post("/api/notify/test", json={"tier": "important"}, headers=web).json()[
        "deliveries"
    ]
    assert (row["status"], row["channel"]) == ("sent", "ntfy")
    assert core.notifier.channels["ntfy"].sent[-1].title == "Sunny OS test"
    codes = [
        client.post("/api/notify/test", json={"tier": "info"}, headers=web).status_code
        for _ in range(12)
    ]
    assert 429 in codes


def test_routes_are_saved_and_wake_is_reserved(client, tokens):
    web = tokens("web")
    body = {"info": ["ntfy"], "important": ["ntfy", "discord"], "wake": ["homeassistant"]}
    saved = client.put("/api/notify/routes", json=body, headers=web)
    assert saved.json()["routes"] == body
    assert client.get("/api/notify", headers=web).json()["routes"] == body
    refused = client.put("/api/notify/routes", json={**body, "wake": ["ntfy"]}, headers=web)
    assert refused.status_code == 422


def test_capabilities_are_listed_and_checked(client, tokens):
    web = tokens("web")
    checked = client.post("/api/capabilities/check", headers=web).json()["items"]
    assert {c["status"] for c in checked} == {"connected", "not_configured"}
    assert client.get("/api/capabilities", headers=web).status_code == 200
