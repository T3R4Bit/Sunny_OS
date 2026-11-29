"""The new routes: closed to the kiosk and the phone, writes behind the right scope."""

import pytest

READS = ["/api/capabilities", "/api/notify", "/api/reminders"]

REMINDER_WRITES = [
    ("post", "/api/reminders/parse", {"text": "in 20 minutes"}),
    ("post", "/api/reminders", {"title": "x", "due_at": "2027-01-01T00:00:00Z"}),
    ("patch", "/api/reminders/r-x", {"title": "y"}),
    ("post", "/api/reminders/r-x/snooze", {"minutes": 5}),
    ("post", "/api/reminders/r-x/complete", {}),
    ("delete", "/api/reminders/r-x", None),
]

ADMIN_WRITES = [
    ("post", "/api/capabilities/check", {}),
    ("put", "/api/notify/routes", {"info": [], "important": [], "wake": []}),
    ("post", "/api/notify/test", {"tier": "info"}),
]

ALL = [("get", path, None) for path in READS] + REMINDER_WRITES + ADMIN_WRITES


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
    for method, path, body in REMINDER_WRITES + ADMIN_WRITES:
        assert call(client, method, path, body, headers).status_code == 403, path
    assert core.notifier.history() == []


def test_chat_scope_edits_reminders_but_not_settings(client, core):
    _, token = core.auth.create("writer", ["read", "chat"])
    headers = {"Authorization": f"Bearer {token}"}
    ok = client.post("/api/reminders/parse", json={"text": "in 5 minutes"}, headers=headers)
    assert ok.status_code == 200
    for method, path, body in ADMIN_WRITES:
        assert call(client, method, path, body, headers).status_code == 403, path


def test_cross_origin_cookie_writes_are_refused(client):
    client.post("/api/auth/fixture-login", json={"profile": "web"})
    evil = {"origin": "https://evil.example"}
    for method, path, body in REMINDER_WRITES + ADMIN_WRITES:
        assert call(client, method, path, body, evil).status_code == 403, path


def test_reminder_lifecycle(client, tokens):
    web = tokens("web")
    parsed = client.post("/api/reminders/parse", json={"text": "tomorrow at 7"}, headers=web).json()
    assert parsed["ok"] and parsed["due_at"] == "2026-11-11T07:00:00-06:00"
    assert parsed["notes"]
    wrong = client.post("/api/reminders/parse", json={"text": "someday"}, headers=web).json()
    assert not wrong["ok"] and wrong["error"] and wrong["due_at"] is None

    made = client.post(
        "/api/reminders",
        json={"kind": "alarm", "title": "  Wake   up ", "due_at": parsed["due_at"]},
        headers=web,
    ).json()
    assert (made["title"], made["status"]) == ("Wake up", "scheduled")
    path = f"/api/reminders/{made['id']}"
    edited = client.patch(path, json={"title": "Up"}, headers=web).json()
    assert (edited["title"], edited["due_at"]) == ("Up", made["due_at"])
    snoozed = client.post(f"{path}/snooze", json={"minutes": 10}, headers=web).json()
    assert snoozed["due_at"] == "2026-11-11T07:10:00-06:00"
    assert client.post(f"{path}/complete", headers=web).json()["status"] == "done"
    listed = client.get("/api/reminders", headers=web).json()
    assert [r["id"] for r in listed["done"]] == [made["id"]]
    assert client.delete(path, headers=web).status_code == 200
    assert client.delete(path, headers=web).status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        {"title": "x", "due_at": "tomorrow"},
        {"title": "x", "due_at": "2027-01-01T00:00:00"},
        {"title": "x", "due_at": "2020-01-01T00:00:00Z"},
        {"title": "", "due_at": "2027-01-01T00:00:00Z"},
        {"title": "x", "due_at": "2027-01-01T00:00:00Z", "kind": "siren"},
    ],
)
def test_bad_reminders_are_refused(client, tokens, body):
    response = client.post("/api/reminders", json=body, headers=tokens("web"))
    assert response.status_code == 422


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


def test_a_due_alarm_reaches_the_open_socket(client, tokens, core, clock):
    web = tokens("web")
    with client.websocket_connect("/api/ws", headers=web) as socket:
        assert socket.receive_json()["type"] == "snapshot"
        client.post(
            "/api/reminders",
            json={"kind": "alarm", "title": "Now", "due_at": "2026-11-10T12:01:00-06:00"},
            headers=web,
        )
        clock.advance(minutes=1)
        for _ in range(400):
            message = socket.receive_json()
            if message["type"] == "alert" and message["data"]["level"] == "alarm":
                assert "Now" in message["data"]["text"]
                break
        else:
            pytest.fail("no alarm frame")
