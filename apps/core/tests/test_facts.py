"""Saved facts: read only, filed ones only, and closed to devices without the chat scope."""

from sunny_os_core.clock import iso


def add(core, fact_id, status, created_at, text="Prefers mornings"):
    core.db.run(
        "INSERT INTO facts (id, day, text, kind, status, created_at) VALUES (?,?,?,?,?,?)",
        (fact_id, created_at[:10], text, "preference", status, created_at),
    )


def test_lists_filed_facts_newest_first(client, core, tokens, clock):
    core.db.run("DELETE FROM facts")
    now = iso(clock.now())
    add(core, "f-old", "filed", "2026-11-01T08:00:00+00:00", "Old fact")
    add(core, "f-new", "filed", now, "New fact")
    add(core, "f-pending", "pending", now, "Not yet approved")
    add(core, "f-gone", "dismissed", now, "Turned down")
    response = client.get("/api/facts", headers=tokens("web"))
    assert response.status_code == 200
    facts = response.json()["facts"]
    assert [f["id"] for f in facts] == ["f-new", "f-old"]
    assert facts[0] == {
        "id": "f-new",
        "day": now[:10],
        "text": "New fact",
        "kind": "preference",
        "created_at": now,
    }


def test_closed_without_the_chat_scope(client, core, tokens):
    assert client.get("/api/facts").status_code == 401
    assert client.get("/api/facts", headers=tokens("kiosk")).status_code == 403
    assert client.get("/api/facts", headers=tokens("phone")).status_code == 403
    _, token = core.auth.create("reader", ["read"])
    assert client.get("/api/facts", headers={"Authorization": f"Bearer {token}"}).status_code == 403
