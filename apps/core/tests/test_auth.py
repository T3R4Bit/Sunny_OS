import json
import re
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sunny_os_core import __main__ as command_line
from sunny_os_core.app import create_app
from sunny_os_core.auth import PRESETS
from sunny_os_core.db import Database
from sunny_os_core.logging_setup import redact
from sunny_os_core.security import CSP, FRAMES, RateLimiter, client_ip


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
    # The microphone for Sunny OS's own pages only; camera and location stay off.
    assert headers["permissions-policy"] == "camera=(), microphone=(self), geolocation=()"


def test_requires_sign_in(client):
    assert client.get("/api/widgets").status_code == 401
    bad = {"Authorization": "Bearer sos_nope"}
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


PASSWORD = "correct horse battery"


def sign_in(http, password=PASSWORD, username="owner", **extra):
    body = {"username": username, "password": password, **extra}
    return http.post("/api/auth/login", json=body)


def test_sign_in_with_password(client, core):
    assert sign_in(client).status_code == 409
    core.auth.set_password("Owner", PASSWORD)
    response = sign_in(client, username="owner")
    assert response.status_code == 200
    assert response.json()["token"] is None
    assert "httponly" in response.headers["set-cookie"].lower()
    session = client.get("/api/auth/session").json()
    assert set(session["scopes"]) == set(PRESETS["web"])


def test_wrong_password_or_name_is_refused(client, core):
    core.auth.set_password("owner", PASSWORD)
    for response in (sign_in(client, "wrong horse battery"), sign_in(client, username="someone")):
        assert response.status_code == 401
        assert "set-cookie" not in response.headers
    assert client.get("/api/widgets").status_code == 401


def test_password_guessing_is_slowed(client, core):
    core.auth.set_password("owner", PASSWORD)
    codes = [sign_in(client, "wrong horse battery").status_code for _ in range(12)]
    assert codes[-1] == 429


def test_sign_in_from_another_site_is_refused(client, core):
    core.auth.set_password("owner", PASSWORD)
    body = {"username": "owner", "password": PASSWORD}
    headers = {"origin": "https://evil.example"}
    assert client.post("/api/auth/login", json=body, headers=headers).status_code == 403


def test_desktop_gets_a_token_and_no_cookie(client, core):
    core.auth.set_password("owner", PASSWORD)
    response = sign_in(client, client="desktop")
    assert "set-cookie" not in response.headers
    headers = {"Authorization": f"Bearer {response.json()['token']}"}
    assert client.get("/api/widgets", headers=headers).status_code == 200
    client.post("/api/auth/logout", headers=headers)
    assert client.get("/api/widgets", headers=headers).status_code == 401


def test_signing_out_ends_the_session_on_the_server(client, core):
    core.auth.set_password("owner", PASSWORD)
    sign_in(client)
    kept = client.cookies.get("sunny_os_session")
    assert client.post("/api/auth/logout").status_code == 200
    assert core.auth.verify(kept) is None


def test_an_unused_sign_in_lapses_but_a_key_does_not(core, clock):
    core.auth.set_password("owner", PASSWORD)
    _, session = core.auth.sign_in("owner", PASSWORD, "Browser", PRESETS["web"])
    _, key = core.auth.create("pi", PRESETS["kiosk"])
    clock.advance(days=29)
    assert core.auth.verify(session)
    clock.advance(days=31)
    assert core.auth.verify(session) is None
    assert core.auth.verify(key)


def test_setting_the_password_ends_wide_tokens_and_sign_ins(core):
    _, old_web = core.auth.create("old browser", PRESETS["web"])
    _, old_reader = core.auth.create("old reader", ["read"])
    _, pi = core.auth.create("pi", PRESETS["kiosk"])
    _, phone = core.auth.create("phone", PRESETS["phone"])
    assert core.auth.set_password("owner", PASSWORD) == 2
    assert core.auth.verify(old_web) is None
    assert core.auth.verify(old_reader) is None
    assert core.auth.verify(pi) and core.auth.verify(phone)
    _, session = core.auth.sign_in("owner", PASSWORD, "Browser", PRESETS["web"])
    core.auth.set_password("owner", "another long password")
    assert core.auth.verify(session) is None
    assert core.auth.sign_in("owner", PASSWORD, "Browser", PRESETS["web"]) is None


def test_the_password_is_not_stored_or_too_short(core):
    with pytest.raises(ValueError):
        core.auth.set_password("owner", "short")
    core.auth.set_password("owner", PASSWORD)
    assert PASSWORD not in str(core.db.get("account"))


def test_only_a_kiosk_key_opens_the_key_door(client, core):
    _, pi = core.auth.create("pi", PRESETS["kiosk"])
    _, phone = core.auth.create("phone", PRESETS["phone"])
    _, wide = core.auth.create("wide", PRESETS["web"])
    for token in (phone, wide, "sos_nope"):
        assert client.post("/api/auth/key", json={"key": token}).status_code == 401
    assert client.post("/api/auth/key", json={"key": pi}).status_code == 200
    assert client.get("/api/auth/session").json()["scopes"] == ["kiosk", "read"]


def test_settings_can_only_make_narrow_keys(client, tokens):
    web = tokens("web")
    for preset, code in (("web", 422), ("desktop", 422), ("phone", 200), ("kiosk", 200)):
        response = client.post("/api/devices", json={"name": "x", "preset": preset}, headers=web)
        assert response.status_code == code, preset


def test_an_old_database_gains_the_kind_column(tmp_path):
    import sqlite3

    path = tmp_path / "old.sqlite3"
    old = sqlite3.connect(path)
    old.execute(
        "CREATE TABLE devices (id TEXT PRIMARY KEY, name TEXT NOT NULL, "
        "token_hash TEXT NOT NULL UNIQUE, scopes TEXT NOT NULL, created_at TEXT NOT NULL, "
        "last_seen TEXT, revoked_at TEXT)"
    )
    old.execute("INSERT INTO devices VALUES ('a','pi','h','[]','2026-11-01',NULL,NULL)")
    old.commit()
    old.close()
    database = Database(path)
    assert database.one("SELECT kind FROM devices")["kind"] == "key"
    database.close()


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
    kiosk = client.get("/api/widgets", headers=tokens("kiosk")).json()
    assert "money" not in kiosk
    full = client.get("/api/widgets", headers=tokens("web")).json()
    assert "money" in full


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
        "Bearer abc.def sos_s3cretvalue /api/ws?token=zzz appid=1&key=qq "
        "balance=1234.50 paid $1,942.00"
    )
    for secret in ("abc.def", "s3cretvalue", "zzz", "qq", "1234.50", "1,942"):
        assert secret not in line


def test_set_password_asks_at_the_terminal(core, monkeypatch, capsys):
    monkeypatch.setattr(command_line.sys.stdin, "isatty", lambda: True, raising=False)
    monkeypatch.setattr("builtins.input", lambda prompt: "owner")
    monkeypatch.setattr(command_line.getpass, "getpass", lambda prompt: PASSWORD)
    command_line.set_password(core.auth)
    assert core.auth.account() == "owner"
    assert PASSWORD not in capsys.readouterr().out


def test_set_password_refuses_two_different_entries(core, monkeypatch):
    answers = iter([PASSWORD, "something else entirely"])
    monkeypatch.setattr(command_line.sys.stdin, "isatty", lambda: True, raising=False)
    monkeypatch.setattr("builtins.input", lambda prompt: "owner")
    monkeypatch.setattr(command_line.getpass, "getpass", lambda prompt: next(answers))
    with pytest.raises(SystemExit):
        command_line.set_password(core.auth)
    assert core.auth.account() is None


def test_a_phone_key_sends_only_what_the_shortcuts_send(client, tokens):
    phone = tokens("phone")

    def send(kind, value):
        body = {"kind": kind, "value": value}
        return client.post("/api/signals", json=body, headers=phone).status_code

    assert send("sleep_focus", "on") == 200
    assert send("alarm_set", "07:00") == 200
    for kind, value in (("manual", "sleeping"), ("desktop", "lock"), ("pi_touch", "touch")):
        assert send(kind, value) == 403, kind
    # Digits that are not 0 to 9, and times that do not exist.
    for value in ("\u00b22:00", "24:00", "12:60"):
        assert send("alarm_set", value) == 422, value


def test_a_phone_key_reads_nothing(client, tokens):
    phone = tokens("phone")
    for path in ("/api/widgets", "/api/sleep", "/api/observer", "/api/layout", "/api/devices"):
        assert client.get(path, headers=phone).status_code == 403, path


def test_the_pi_screen_is_sent_only_what_it_shows(client, tokens, core):
    import asyncio

    asyncio.run(core.widgets.refresh("activity"))
    assert "activity" not in client.get("/api/widgets", headers=tokens("kiosk")).json()
    assert "activity" in client.get("/api/widgets", headers=tokens("web")).json()


def test_the_pi_screen_cannot_flap_the_sleep_state(client, tokens):
    kiosk = tokens("kiosk")
    codes = [
        client.post("/api/sleep/toggle", json={"state": "awake"}, headers=kiosk).status_code
        for _ in range(20)
    ]
    assert codes[0] == 200 and codes[-1] == 429


def test_settings_shows_where_a_key_was_last_used(client, core):
    _, key = core.auth.create("pi", PRESETS["kiosk"])
    client.get("/api/widgets", headers={"Authorization": f"Bearer {key}"})
    assert core.auth.list()[0]["last_ip"] == "100.64.0.5"


LAYOUT = {"items": [{"id": "clock", "size": "S", "x": 0, "y": 0}]}


def test_the_dashboard_layout_survives_signing_in_again(client, core):
    core.auth.set_password("owner", PASSWORD)
    sign_in(client)
    saved = client.put("/api/layout", json=LAYOUT).json()
    client.post("/api/auth/logout")
    sign_in(client)
    assert client.get("/api/layout").json() == saved


def test_the_first_sign_in_takes_over_the_old_layout(client, core):
    _, old = core.auth.create("old browser", PRESETS["web"])
    headers = {"Authorization": f"Bearer {old}"}
    saved = client.put("/api/layout", json=LAYOUT, headers=headers).json()
    core.auth.set_password("owner", PASSWORD)
    sign_in(client)
    assert client.get("/api/layout").json() == saved


def test_an_open_socket_follows_the_idle_rule(core, clock):
    core.auth.set_password("owner", PASSWORD)
    used, _ = core.auth.sign_in("owner", PASSWORD, "Browser", PRESETS["web"])
    idle, _ = core.auth.sign_in("owner", PASSWORD, "Browser", PRESETS["web"])
    clock.advance(days=20)
    core.auth.touch(used.id)
    clock.advance(days=20)
    assert core.auth.active(used.id)
    assert not core.auth.active(idle.id)
    core.auth.touch(idle.id)
    assert not core.auth.active(idle.id)


def test_activity_on_the_socket_counts_as_use(client, tokens, core, clock):
    core.auth.set_password("owner", PASSWORD)
    device, token = core.auth.sign_in("owner", PASSWORD, "Browser", PRESETS["web"])
    with client.websocket_connect(
        "/api/ws", headers={"Authorization": f"Bearer {token}"}
    ) as socket:
        socket.receive_json()
        clock.advance(days=2)
        socket.send_json({"type": "activity", "kind": "app"})
        socket.send_json({"type": "ping"})
        while socket.receive_json()["type"] != "pong":
            pass
    row = core.db.one("SELECT last_seen FROM devices WHERE id = ?", (device.id,))
    assert row["last_seen"].startswith("2026-11-12")


def test_frames_are_only_for_the_sites_a_page_can_show():
    """The web app makes the addresses, core allows them, and the desktop app repeats the list."""
    root = Path(__file__).parents[3]
    config = json.loads((root / "apps/desktop/src-tauri/tauri.conf.json").read_text("utf-8"))
    rules = dict(r.strip().split(" ", 1) for r in config["app"]["security"]["csp"].split(";"))
    assert tuple(rules["frame-src"].split()) == FRAMES
    sites = (root / "apps/web/src/notes/sites.ts").read_text("utf-8")
    made = {f"https://{host}" for host in re.findall(r"`https://([\w.-]+)/", sites)}
    assert made == set(FRAMES) - {"https://www.google.com"}
    assert f"frame-src {' '.join(FRAMES)};" in CSP
