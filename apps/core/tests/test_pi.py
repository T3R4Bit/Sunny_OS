from sunny_os_core.auth import PRESETS


def keyed(core, preset):
    _, token = core.auth.create(preset, PRESETS[preset])
    return {"Authorization": f"Bearer {token}"}


def test_a_person_asks_and_the_updater_answers(client, tokens, core, clock):
    web, agent = tokens("web"), keyed(core, "updater")
    assert client.get("/api/pi/task", headers=agent).json()["action"] is None
    asked = client.post("/api/pi/update", json={"action": "check"}, headers=web).json()
    assert asked["pending"] == "check" and asked["online"]
    task = client.get("/api/pi/task", headers=agent).json()
    assert task == {"request_id": asked["request_id"], "action": "check"}
    report = {"request_id": task["request_id"], "ok": True, "waiting": 2, "packages": ["a", "b"]}
    assert client.post("/api/pi/report", json=report, headers=agent).status_code == 200
    state = client.get("/api/pi/update", headers=web).json()
    assert (state["pending"], state["last_action"], state["waiting"]) == (None, "check", 2)
    clock.advance(minutes=10)
    assert client.get("/api/pi/update", headers=web).json()["online"] is False


def test_the_pi_screen_has_the_button(client, tokens):
    kiosk = tokens("kiosk")
    assert client.get("/api/build", headers=kiosk).status_code == 200
    asked = client.post("/api/pi/update", json={"action": "install"}, headers=kiosk)
    assert asked.json()["pending"] == "install"


def test_only_check_and_install_can_be_asked(client, tokens):
    web = tokens("web")
    for body in ({"action": "reboot"}, {"action": "check; rm -rf /"}, {}):
        assert client.post("/api/pi/update", json=body, headers=web).status_code == 422


def test_a_second_wish_waits_unless_the_first_is_old(client, tokens, clock):
    web = tokens("web")
    assert client.post("/api/pi/update", json={"action": "check"}, headers=web).status_code == 200
    assert client.post("/api/pi/update", json={"action": "install"}, headers=web).status_code == 409
    clock.advance(minutes=31)
    assert client.post("/api/pi/update", json={"action": "install"}, headers=web).status_code == 200


def test_a_report_for_another_wish_changes_nothing(client, tokens, core):
    web, agent = tokens("web"), keyed(core, "updater")
    client.post("/api/pi/update", json={"action": "install"}, headers=web)
    stale = {"request_id": "0000", "ok": True}
    assert client.post("/api/pi/report", json=stale, headers=agent).json()["action"] == "install"


def test_the_updater_key_can_do_nothing_else(client, core):
    agent = keyed(core, "updater")
    for method, path in (
        ("get", "/api/widgets"),
        ("get", "/api/build"),
        ("get", "/api/pi/update"),
        ("post", "/api/pi/update"),
        ("post", "/api/signals"),
        ("post", "/api/sleep/toggle"),
        ("get", "/api/devices"),
    ):
        response = client.request(method, path, headers=agent, json={})
        assert response.status_code == 403, path


def test_no_other_key_or_sign_in_can_pose_as_the_updater(client, tokens):
    for preset in ("web", "desktop", "kiosk", "phone"):
        assert client.get("/api/pi/task", headers=tokens(preset)).status_code == 403, preset


def test_setting_the_password_keeps_the_updater_key(core):
    _, token = core.auth.create("pi updater", PRESETS["updater"])
    core.auth.set_password("owner", "correct horse battery")
    assert core.auth.verify(token)


def test_open_pages_are_told_of_every_change(client, tokens, core):
    web, agent = tokens("web"), keyed(core, "updater")
    with client.websocket_connect("/api/ws", headers=tokens("kiosk")) as socket:
        socket.receive_json()

        def told():
            while socket.receive_json()["type"] != "pi":
                pass
            return True

        asked = client.post("/api/pi/update", json={"action": "check"}, headers=web).json()
        assert told()
        client.get("/api/pi/task", headers=agent)
        assert told()
        report = {"request_id": asked["request_id"], "ok": True}
        client.post("/api/pi/report", json=report, headers=agent)
        assert told()


def test_the_build_names_what_the_page_loads(client, tokens, tmp_path):
    page = (
        '<script type="module" src="/assets/index-a1.js"></script>'
        '<link rel="stylesheet" href="/assets/index-b2.css"><link rel="icon" href="/mark.svg">'
    )
    (tmp_path / "index.html").write_text(page, "utf-8")
    client.app.state.web_dist = tmp_path
    found = client.get("/api/build", headers=tokens("kiosk")).json()
    assert found["assets"] == ["/assets/index-a1.js", "/assets/index-b2.css"]
