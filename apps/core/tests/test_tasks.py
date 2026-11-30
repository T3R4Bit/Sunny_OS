"""The to-do routes."""


def test_add_edit_and_delete(client, tokens, core):
    web = tokens("web")
    body = {"title": "  Book the dyno ", "due": "2026-11-20"}
    assert client.post("/api/tasks", json=body, headers=web).status_code == 200
    [made] = [t for t in core.tasks.open() if t.title == "Book the dyno"]
    assert made.due == "2026-11-20"
    edit = {"title": "Book the dyno slot", "due": None}
    assert client.put(f"/api/tasks/{made.id}", json=edit, headers=web).status_code == 200
    [changed] = [t for t in core.tasks.open() if t.id == made.id]
    assert (changed.title, changed.due) == ("Book the dyno slot", None)
    shown = client.get("/api/widgets", headers=web).json()["tasks"]["data"]["open"]
    assert made.id in {t["id"] for t in shown}
    assert client.delete(f"/api/tasks/{made.id}", headers=web).status_code == 200
    assert made.id not in {t.id for t in core.tasks.open()}
    assert client.delete(f"/api/tasks/{made.id}", headers=web).status_code == 404
    assert client.put(f"/api/tasks/{made.id}", json=edit, headers=web).status_code == 404


def test_bad_to_dos_are_refused(client, tokens):
    web = tokens("web")
    for body in ({"title": "   "}, {"title": "x" * 201}, {"title": "x", "due": "friday"}, {}):
        assert client.post("/api/tasks", json=body, headers=web).status_code == 422, body


def test_the_kiosk_and_read_only_devices_cannot_write(client, tokens):
    for preset in ("kiosk", "phone"):
        device = tokens(preset)
        for method, path in (("post", "/api/tasks"), ("put", "/api/tasks/t-1")):
            response = client.request(method, path, headers=device, json={"title": "x"})
            assert response.status_code == 403, (preset, path)
        assert client.delete("/api/tasks/t-1", headers=device).status_code == 403
