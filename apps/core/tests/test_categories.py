"""Categories in the sidebar, and the recipe book a database can start as."""

from __future__ import annotations

import pytest
from sunny_os_core.pages import database
from sunny_os_core.pages import text as t
from sunny_os_core.pages.store import PageRefused

from .test_pages import put


@pytest.fixture
def store(core):
    core.pages.root.mkdir(parents=True)
    return core.pages


def shown(store) -> dict[str, str]:
    return {r.path: r.category for r in store.rows() if not r.parent}


def test_categories_are_kept_in_the_top_contents_file(store):
    for name in ("Recipes", "KSU", "Inbox"):
        store.create("", name, "", "You")
    store.create("stuff", "Loose", "", "You")
    store.set_categories([("Food", ["recipes", "Nowhere"]), ("School", ["KSU"]), ("Music", [])])

    assert store.categories() == ["Food", "School", "Music"], "an empty one stays"
    assert shown(store) == {"Recipes": "Food", "KSU": "School", "Inbox": "", "stuff": ""}
    props = t.split((store.root / "__d.md").read_text("utf-8"))[0]
    assert props["categories"] == {"Food": ["Recipes"], "School": ["KSU"], "Music": []}, (
        "names are spelled as the pages are, and names of nothing are left out"
    )
    # Other changes write the contents file again, and keep the categories.
    store.create("", "Later", "", "You")
    store.move("KSU", None, None, "Recipes", "You")
    assert store.categories() == ["Food", "School", "Music"]
    assert shown(store)["KSU"] == "School"


def test_a_page_keeps_its_category_when_renamed_and_leaves_it_when_moved_in(store):
    store.create("", "Recipes", "", "You")
    store.create("", "Box", "", "You")
    store.categorize("Recipes", "Food")
    store.move("Recipes", None, "Cookbook", None, "You")
    assert shown(store)["Cookbook"] == "Food"
    store.move("Cookbook", "Box", None, None, "You")
    assert store.categories() == ["Food"]
    assert "Cookbook" not in str(t.split((store.root / "__d.md").read_text("utf-8"))[0])
    store.trash("Box")
    assert shown(store) == {}


def test_categorize_moves_a_page_between_categories_and_makes_new_ones(store):
    for name in ("Recipes", "Hermes notes"):
        store.create("", name, "", "You")
    store.categorize("Recipes", "Food")
    store.categorize("recipes", "food")
    assert store.categories() == ["Food"], "names are matched without regard to capitals"
    store.categorize("Recipes", "Kitchen")
    assert store.categories() == ["Food", "Kitchen"]
    assert shown(store)["Recipes"] == "Kitchen"


def test_open_clients_are_told_when_categories_change(store):
    store.create("", "Recipes", "", "You")
    store.take_news()
    store.categorize("Recipes", "Food")
    news = store.take_news()
    assert news.categories and not news.paths, "only the contents file changed"
    assert not store.take_news().categories
    # Written in Obsidian, or by another device's Sunny OS.
    put(store, "__d", '---\ncategories: {"Kitchen": ["Recipes"]}\n---\n')
    store.scan()
    assert store.take_news().categories


def test_a_category_change_reaches_open_clients(client, tokens):
    owner = tokens("web")
    client.post("/api/pages", json={"title": "Recipes"}, headers=owner)
    with client.websocket_connect("/api/ws", headers=owner) as ws:
        ws.receive_json()
        body = {"categories": [{"name": "Food", "pages": ["Recipes"]}]}
        client.put("/api/pages/categories", json=body, headers=owner)
        for _ in range(60):
            message = ws.receive_json()
            if message["type"] == "pages":
                break
        assert message["data"]["categories"] is True


def test_two_categories_cannot_share_a_name(store):
    with pytest.raises(PageRefused):
        store.set_categories([("Food", []), ("food", [])])
    with pytest.raises(PageRefused):
        store.set_categories([("  ", [])])


def test_categories_written_outside_are_read(store):
    store.create("", "KSU", "", "You")
    put(store, "__d", '---\ncategories: {"School": ["KSU"], "": ["x"], "Big": "KSU, nope"}\n---\n')
    assert store.categories() == ["School", "Big"]
    assert shown(store) == {"KSU": "School"}, "a page is in the first category that names it"


def test_folders_that_sunny_os_writes_can_have_a_category(store):
    put(store, "Hermes/Note", "Written by Hermes")
    store.scan()
    store.categorize("Hermes", "Sunny")
    assert shown(store) == {"Hermes": "Sunny"}


def test_category_routes(client, tokens):
    owner = tokens("web")
    client.post("/api/pages", json={"title": "Recipes"}, headers=owner)
    made = client.post(
        "/api/pages", json={"title": "Tacos night", "category": "Food"}, headers=owner
    ).json()
    assert made["category"] == "Food"
    listed = client.get("/api/pages", headers=owner).json()
    assert listed["categories"] == ["Food"]

    body = {"categories": [{"name": "School", "pages": []}, {"name": "Food", "pages": ["Recipes"]}]}
    saved = client.put("/api/pages/categories", json=body, headers=owner).json()
    assert saved["categories"] == ["School", "Food"]
    found = {p["path"]: p["category"] for p in saved["pages"]}
    assert (found["Recipes"], found["Tacos night"]) == ("Food", "")
    twice = {"categories": [{"name": "A", "pages": []}, {"name": "a", "pages": []}]}
    assert client.put("/api/pages/categories", json=twice, headers=owner).status_code == 409
    for bad in ("", "x" * 41, "a\nb"):
        wrong = {"categories": [{"name": bad, "pages": []}]}
        assert client.put("/api/pages/categories", json=wrong, headers=owner).status_code == 422
    reader = tokens("kiosk")
    assert client.put("/api/pages/categories", json=body, headers=reader).status_code == 403


# ── recipes ───────────────────────────────────────────────────────────────────


def test_a_recipe_book_starts_with_columns_views_and_a_page_to_fill_in(client, core, tokens):
    store = core.pages
    owner = tokens("web")
    client.post("/api/pages", json={"title": "Recipes"}, headers=owner)
    body = {"path": "Recipes", "info": {}, "starter": "recipes"}
    made = client.put("/api/pages/database", json=body, headers=owner).json()
    names = [c["name"] for c in made["info"]["columns"]]
    assert names[:3] == ["Cuisine", "Meal", "Tags"]
    assert {"Prep min", "Cook min", "Total min", "Servings", "Rating", "Last made"} <= set(names)
    views = {v["name"]: v for v in made["info"]["views"]}
    assert views["Favorites"]["filters"] == [{"column": "Tags", "op": "is", "value": "Favorite"}]
    for view in views.values():
        for name in [view.get("group"), view.get("sort"), *view.get("hidden", [])]:
            assert not name or name in [*names, "Name"], f"{view['name']} names {name}"

    row = client.post(
        "/api/pages/database/row",
        json={"path": "Recipes", "title": "Steak Tacos", "props": {"Tags": ["Quick"]}},
        headers=owner,
    ).json()["path"]
    text = store.page(row).text
    assert "## Ingredients" in text and "## Steps" in text
    assert t.split(text)[0] == {"Tags": ["Quick"]}
    # A row made with text of its own keeps it.
    other = database.add_row(store, "Recipes", "Toast", {}, "Bread.", "You")
    assert store.page(other).text == "Bread."


def test_the_recipe_columns_match_a_notion_recipe_database_brought_in():
    """A Notion database with Prep (min) is brought in as Prep min, which the book uses too."""
    from sunny_os_core.pages.notion import _column_name

    taken: set[str] = set()
    notion = ["Cuisine", "Meal", "Tags", "Prep (min)", "Cook (min)", "Servings", "Rating"]
    brought = [_column_name(n, taken) for n in [*notion, "Last made", "Source URL"]]
    assert set(brought) <= {c.name for c in database.RECIPES.columns}
