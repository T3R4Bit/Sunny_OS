"""The new routes: closed to the kiosk and the phone, writes behind the right scope."""

import pytest

READS = ["/api/capabilities"]

ADMIN_WRITES = [
    ("post", "/api/capabilities/check", {}),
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


def test_cross_origin_cookie_writes_are_refused(client):
    client.post("/api/auth/fixture-login", json={"profile": "web"})
    evil = {"origin": "https://evil.example"}
    for method, path, body in ADMIN_WRITES:
        assert call(client, method, path, body, evil).status_code == 403, path


def test_capabilities_are_listed_and_checked(client, tokens):
    web = tokens("web")
    checked = client.post("/api/capabilities/check", headers=web).json()["items"]
    assert {c["status"] for c in checked} == {"connected"}
    assert client.get("/api/capabilities", headers=web).status_code == 200
