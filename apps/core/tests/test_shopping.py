def test_list_takes_commas_and_never_doubles(core):
    assert core.shopping.add("Milk, eggs\nbread, , milk") == 3
    assert [i.name for i in core.shopping.data().items] == ["Milk", "eggs", "bread"]

    milk = core.shopping.data().items[0]
    assert core.shopping.toggle(milk.id)
    assert [i.name for i in core.shopping.data().got] == ["Milk"]
    # Asking for it again brings the same entry back.
    assert core.shopping.add("MILK") == 1
    assert core.shopping.data().got == []

    core.shopping.toggle(milk.id)
    core.shopping.clear_got()
    assert [i.name for i in core.shopping.data().items] == ["eggs", "bread"]
    assert not core.shopping.toggle("s-missing")


def test_routes_need_the_chat_scope(client, tokens, core):
    web, kiosk = tokens("web"), tokens("kiosk")
    assert client.post("/api/shopping", json={"text": "tape"}, headers=kiosk).status_code == 403
    assert client.post("/api/shopping", json={"text": "tape"}, headers=web).status_code == 200
    item = core.shopping.data().items[-1]
    assert client.post(f"/api/shopping/{item.id}/toggle", headers=web).status_code == 200
    assert client.post("/api/shopping/clear", headers=web).status_code == 200
    assert client.delete(f"/api/shopping/{item.id}", headers=web).status_code == 404
