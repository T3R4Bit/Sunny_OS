from fastapi.testclient import TestClient
from parhelion_core.app import create_app
from parhelion_core.logging_setup import redact
from parhelion_core.security import RateLimiter, client_ip


def test_non_tailnet_sources_are_refused(core):
    app = create_app(core=core)
    with TestClient(app, base_url="https://testserver", client=("192.168.1.20", 1)) as outside:
        assert outside.get("/api/health").status_code == 403
        assert outside.get("/").status_code == 403
        forged = outside.get("/api/health", headers={"x-forwarded-for": "100.64.0.1"})
        assert forged.status_code == 403


def test_forwarded_for_only_through_trusted_proxy(settings):
    import ipaddress

    proxies = [ipaddress.ip_network("172.18.0.2/32")]
    assert client_ip("172.18.0.2", "100.64.0.9", proxies) == "100.64.0.9"
    assert client_ip("172.18.0.2", "100.64.0.9, 203.0.113.7", proxies) == "203.0.113.7"
    assert client_ip("203.0.113.7", "100.64.0.9", proxies) == "203.0.113.7"


def test_security_headers(client):
    headers = client.get("/api/health").headers
    assert "script-src 'self'" in headers["content-security-policy"]
    assert "unsafe" not in headers["content-security-policy"]


def test_requires_sign_in(client):
    assert client.get("/api/widgets").status_code == 401
    bad = {"Authorization": "Bearer phl_nope"}
    assert client.get("/api/widgets", headers=bad).status_code == 401


def test_web_cookie_is_locked_down(client):
    response = client.post("/api/auth/fixture-login", json={"profile": "web"})
    cookie = response.headers["set-cookie"].lower()
    for flag in ("httponly", "secure", "samesite=strict"):
        assert flag in cookie
    assert client.get("/api/widgets").status_code == 200
    crossed = client.post(
        "/api/sleep/toggle",
        json={"state": "sleeping"},
        headers={"origin": "https://evil.example"},
    )
    assert crossed.status_code == 403


def test_login_with_token(client, core):
    _, token = core.auth.create("browser", ["read"])
    assert client.post("/api/auth/login", json={"token": token}).status_code == 200
    assert client.get("/api/auth/session").json()["scopes"] == ["read"]


def test_kiosk_is_read_only_plus_sleep_toggle(client, tokens):
    kiosk = tokens("kiosk")
    assert client.get("/api/widgets", headers=kiosk).status_code == 200
    assert client.get("/api/observer", headers=kiosk).status_code == 200
    toggled = client.post("/api/sleep/toggle", json={"state": "sleeping"}, headers=kiosk)
    assert toggled.json()["state"] == "sleeping"
    for method, path in (
        ("get", "/api/money"),
        ("get", "/api/health-data"),
        ("get", "/api/chats"),
        ("get", "/api/debrief"),
        ("get", "/api/settings"),
        ("get", "/api/stats"),
        ("get", "/api/devices"),
        ("put", "/api/layout"),
        ("post", "/api/approvals/fx-approval-1"),
        ("post", "/api/signals"),
    ):
        response = client.request(method, path, headers=kiosk, json={})
        assert response.status_code == 403, path


def test_kiosk_never_receives_money(client, tokens, core):
    import asyncio

    asyncio.run(core.widgets.refresh("money"))
    asyncio.run(core.widgets.refresh("warren"))
    kiosk = client.get("/api/widgets", headers=tokens("kiosk")).json()
    assert "money" not in kiosk and "warren" not in kiosk
    full = client.get("/api/widgets", headers=tokens("web")).json()
    assert "money" in full and "warren" in full


def test_kiosk_cannot_be_granted_finance(core):
    device, _ = core.auth.create("pi", ["read", "kiosk", "finance:read", "chat"])
    assert device.scopes == {"read", "kiosk"}


def test_socket_snapshot_hides_money_from_kiosk(client, tokens, core):
    import asyncio

    asyncio.run(core.widgets.refresh("money"))
    with client.websocket_connect("/api/ws", headers=tokens("kiosk")) as socket:
        message = socket.receive_json()
        assert message["type"] == "snapshot"
        assert "money" not in message["data"]["widgets"]


def test_signals_scope_is_narrow_and_rate_limited(client, tokens):
    phone = tokens("phone")
    ok = client.post("/api/signals", json={"kind": "sleep_focus", "value": "on"}, headers=phone)
    assert ok.status_code == 200
    assert client.get("/api/widgets", headers=phone).status_code == 403
    bad = client.post("/api/signals", json={"kind": "alarm", "value": "x"}, headers=phone)
    assert bad.status_code == 422
    codes = [
        client.post(
            "/api/signals", json={"kind": "sleep_focus", "value": "on"}, headers=phone
        ).status_code
        for _ in range(40)
    ]
    assert 429 in codes


def test_revocation(client, tokens, core):
    web = tokens("web")
    device_id = client.get("/api/auth/session", headers=web).json()["device_id"]
    assert client.delete(f"/api/devices/{device_id}", headers=web).status_code == 200
    assert client.get("/api/widgets", headers=web).status_code == 401


def test_rate_limiter_refills():
    now = [0.0]
    limiter = RateLimiter(2, 60, lambda: now[0])
    assert limiter.allow("a") and limiter.allow("a") and not limiter.allow("a")
    now[0] = 31
    assert limiter.allow("a")


def test_logs_redact_secrets_and_amounts():
    line = redact(
        "Bearer abc.def phl_s3cretvalue /api/ws?token=zzz appid=1&key=qq "
        "balance=1234.50 paid $1,942.00"
    )
    for secret in ("abc.def", "s3cretvalue", "zzz", "qq", "1234.50", "1,942"):
        assert secret not in line
