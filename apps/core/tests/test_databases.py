"""Databases, files, templates, copies and the export."""

from __future__ import annotations

import base64
import io
import zipfile

import pytest
from sunny_os_core.pages import database
from sunny_os_core.pages import text as t
from sunny_os_core.pages.paths import PathRefused
from sunny_os_core.pages.store import PageMissing, PageRefused
from sunny_os_core.schemas import DatabaseColumn, DatabaseInfo, DatabaseView

from .test_assistants import key, rpc
from .test_pages import put

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
)


@pytest.fixture
def store(core):
    core.pages.root.mkdir(parents=True)
    return core.pages


@pytest.fixture
def books(store) -> str:
    store.create("", "Books", "What to read.\n", "You")
    info = DatabaseInfo(
        columns=[
            DatabaseColumn(name="Status", kind="select", options=["To read", "Done: yes"]),
            DatabaseColumn(name="Tags", kind="multi", options=["a", "b"]),
            DatabaseColumn(name="Größe", kind="number"),
        ],
        views=[
            DatabaseView(name="Board", kind="board", group="Status", sort="Größe", descending=True)
        ],
    )
    return database.save(store, "Books", info, "You")


def test_a_database_is_a_page_and_its_rows_are_pages(store, books):
    assert store.page("Books").text.endswith("What to read.\n"), "its own text stays"
    assert next(r for r in store.rows() if r.path == "Books").database
    row = database.add_row(
        store, "Books", "Dune", {"Status": "Done: yes", "Tags": ["a"]}, "", "You"
    )
    assert store.page(row).text == '---\nStatus: "Done: yes"\nTags: ["a"]\n---\n'
    put(store, "Books/From Obsidian", "---\nStatus: To read\nGröße: 12\n---\nHi")
    store.scan()
    found = database.read(store, "Books")
    assert found.info.views[0].descending is True
    assert {r.title: r.props for r in found.rows} == {
        "Dune": {"Status": "Done: yes", "Tags": ["a"]},
        "From Obsidian": {"Status": "To read", "Größe": "12"},
    }
    assert database.add_row(store, "Books", "Dune", {}, "", "You") == "Books/Dune 2"


def test_renaming_a_column_changes_every_row_and_view(store, books):
    row = database.add_row(store, "Books", "Dune", {"Status": "To read"}, "Text", "You")
    database.rename_column(store, "Books", "Status", "State", "You")
    assert store.page(row).props == {"State": "To read"}
    info = database.read(store, "Books").info
    assert info.columns[0].name == "State" and info.views[0].group == "State"
    with pytest.raises(PageRefused, match="already"):
        database.rename_column(store, "Books", "State", "tags", "You")
    with pytest.raises(PageRefused, match="no column"):
        database.rename_column(store, "Books", "Nope", "X", "You")


def test_a_database_that_cannot_be_read_still_opens(store):
    put(store, "Odd", "---\ndatabase: {columns: 3}\n---\n")
    put(store, "Plain", "x")
    store.scan()
    assert database.read(store, "Odd").info.views[0].name == "Table"
    with pytest.raises(PageRefused, match="not a database"):
        database.read(store, "Plain")


def test_properties_shown_leave_out_sunnys_own(store, books):
    assert store.page("Books").props == {}
    store.set_props("Books", {"icon": "📚", "favorite": "true"}, "You")
    row = next(r for r in store.rows() if r.path == "Books")
    assert (row.icon, row.favorite, row.database) == ("📚", True, True)


def test_a_locked_page_is_the_owners_alone(store):
    store.create("", "Will", "---\nlocked: true\n---\nText", "You")
    assert store.page("Will").locked
    with pytest.raises(PageRefused, match="locked"):
        store.append("Will", "more", "", "Sunny")
    store.append("Will", "more", "", "You")


def test_a_locked_page_is_not_moved_or_trashed_by_an_assistant(store):
    store.create("", "Papers", "", "You")
    store.create("Papers", "Will", "---\nlocked: true\n---\nText", "You")
    for path in ("Papers/Will", "Papers"):
        with pytest.raises(PageRefused, match="locked Papers/Will"):
            store.trash(path, "Sunny")
        with pytest.raises(PageRefused, match="locked Papers/Will"):
            store.move(path, None, "Other", None, "Sunny")
    assert store.move("Papers", None, "Files", None, "You") == "Files"
    store.trash("Files")


def test_duplicates_and_templates(store):
    store.create("templates", "Weekly", "---\nfavorite: true\nkind: week\n---\n## Plan\n", "You")
    assert store.from_template("templates/Weekly", "You") == "---\nkind: week\n---\n## Plan\n"
    store.create("", "Trip", "A", "You")
    store.create("Trip", "Day", "B", "You")
    assert store.duplicate("Trip", "You") == "Trip copy"
    assert store.page("Trip copy/Day").text == "B"
    assert store.duplicate("Trip", "You") == "Trip copy 2"
    assert store.free_name("", "Trip") == "Trip 2"


def test_pictures_are_kept_by_month_and_found_by_name(store):
    path = store.add_file("My photo.PNG", PNG)
    assert path == "files/2026-11/My photo.png"
    assert store.add_file("My photo.png", b"x") == "files/2026-11/My photo 2.png"
    assert store.file("my photo.png").read_bytes() == PNG
    assert store.file(path).read_bytes() == PNG
    (store.root / "notes").mkdir()
    (store.root / "notes/chart.webp").write_bytes(b"w")
    store.scan()
    assert store.file("chart.webp", "notes/Page").name == "chart.webp"
    assert [r.path for r in store.rows()] == [], "a file is not a page"


@pytest.mark.parametrize("name", ["../../evil.png", "a/b\\c.png", ".hidden.png", "con.png"])
def test_a_file_cannot_choose_where_it_goes(store, name):
    try:
        path = store.add_file(name, PNG)
    except (PageRefused, PathRefused):
        return
    assert path.startswith("files/2026-11/") and path.count("/") == 2


@pytest.mark.parametrize("name", ["noending", "page.md", "x.", "a.b/c"])
def test_files_that_are_not_attachments_are_refused(store, name):
    with pytest.raises(PageRefused):
        store.add_file(name, PNG)


def test_files_outside_the_vault_are_not_served(store, tmp_path):
    (tmp_path / "secret.png").write_bytes(b"s")
    (store.root / ".trash").mkdir()
    (store.root / ".trash/old.png").write_bytes(b"s")
    store.scan()
    for target in ("../secret.png", "../../secret.png", "old.png", ".trash/old.png", "", "/"):
        with pytest.raises(PageMissing):
            store.file(target)


def test_the_export_is_the_vault_without_its_trash(store):
    store.create("notes", "Keep", "text", "You")
    store.create("notes", "Gone", "x", "You")
    store.trash("notes/Gone")
    store.add_file("p.png", PNG)
    out = io.BytesIO()
    store.export(out)
    names = set(zipfile.ZipFile(out).namelist())
    assert {"notes/Keep.md", "files/2026-11/p.png"} <= names
    assert not [n for n in names if "Gone" in n or n.startswith(".")]


def test_routes(client, core, tokens):
    owner = tokens("web")
    made = client.post("/api/pages", json={"title": "Films", "free": True}, headers=owner).json()
    body = {"path": made["path"], "info": {}}
    first = client.put("/api/pages/database", json=body, headers=owner).json()
    assert [c["name"] for c in first["info"]["columns"]] == ["Status", "Date"], (
        "a set to start from"
    )
    row = client.post(
        "/api/pages/database/row",
        json={"path": "Films", "props": {"Status": "Done"}},
        headers=owner,
    ).json()["path"]
    assert row == "Films/Untitled"
    cell = {"path": row, "props": {"Status": "", "Date": "2026-12-20", "Tags": ["x", " "]}}
    saved = client.patch("/api/pages/item", json=cell, headers=owner).json()["page"]
    assert saved["props"] == {"Date": "2026-12-20", "Tags": ["x"]}
    for bad in ("database", "a: b", "1st", "x" * 50, "a\nb"):
        wrong = {"path": row, "props": {bad: "x"}}
        assert client.patch("/api/pages/item", json=wrong, headers=owner).status_code == 422, bad

    sent = {"name": "p.png", "data": base64.b64encode(PNG).decode()}
    path = client.post("/api/pages/file", json=sent, headers=owner).json()["path"]
    got = client.get("/api/pages/file", params={"target": path}, headers=owner).json()
    assert got["type"] == "image/png" and base64.b64decode(got["data"]) == PNG
    junk = {"name": "p.png", "data": "not base64!"}
    assert client.post("/api/pages/file", json=junk, headers=owner).status_code == 422
    zipped = client.get("/api/pages/export", headers=owner)
    assert "Films.md" in zipfile.ZipFile(io.BytesIO(zipped.content)).namelist()
    for kiosk_path in ("export", f"file?target={path}", "database?path=Films"):
        reply = client.get(f"/api/pages/{kiosk_path}", headers=tokens("kiosk"))
        assert reply.status_code == 403


def test_assistants_use_databases(client, core):
    mine = key(core, "Sunny")

    def call(tool: str, **arguments) -> str:
        reply = rpc(client, mine, "tools/call", {"name": tool, "arguments": arguments})
        return reply.json()["result"]["content"][0]["text"]

    columns = [{"name": "Status", "kind": "select", "options": ["Open", "Won"]}]
    assert "Made Leads" in call("create_database", title="Leads", columns=columns)
    assert (
        call("add_row", path="Leads", title="Ana", cells={"Status": "Open"}) == "Added Leads/Ana."
    )
    call("set_properties", path="Leads/Ana", properties={"Status": "Won"})
    text = call("read_database", path="Leads")
    assert "- Status: select (Open, Won)" in text and "- Leads/Ana | Status: Won" in text
    assert t.split(core.pages.page("Leads").text)[0]["database"]["views"][1]["group"] == "Status"


def test_a_rollup_gets_what_the_named_pages_hold(store):
    store.create("", "Parts", "", "You")
    store.create("Parts", "Sail", '---\nCost: 40\nTags: ["a", "b"]\n---\n', "You")
    store.create("Parts", "Rope", "---\nCost: 2\n---\n", "You")
    store.create("", "Boats", "", "You")
    info = DatabaseInfo(
        columns=[
            DatabaseColumn(name="Needs", kind="page"),
            DatabaseColumn(
                name="Price", kind="rollup", relation="Needs", target="Cost", show="sum"
            ),
            DatabaseColumn(name="Double", kind="formula", formula='prop("Price") * prop("Needs")'),
        ],
        views=[DatabaseView(name="Plan", kind="timeline", date="Start day", end="Needs")],
    )
    database.save(store, "Boats", info, "You")
    database.add_row(store, "Boats", "One", {"Needs": ["Parts/Sail", "Rope", "Gone"]}, "", "You")
    data = database.read(store, "Boats")
    assert {k: (v.title, v.props) for k, v in data.related.items()} == {
        "Parts/Sail": ("Sail", {"Cost": "40", "Tags": ["a", "b"]}),
        "Rope": ("Rope", {"Cost": "2"}),
    }
    database.rename_column(store, "Boats", "Needs", "Uses", "You")
    columns = {c.name: c for c in database.read(store, "Boats").info.columns}
    assert columns["Price"].relation == "Uses"
    assert columns["Double"].formula == 'prop("Price") * prop("Uses")'
    assert database.read(store, "Boats").info.views[0].end == "Uses"


@pytest.mark.parametrize(
    ("formula", "renamed"),
    [
        ('prop("Price") * 2', 'prop("Cost") * 2'),
        ("prop('Price') * 2", 'prop("Cost") * 2'),
        ("prop( \"Price\" ).abs()+prop(\n'Price')", 'prop("Cost").abs()+prop("Cost")'),
        # Words that only look like it stay as they are.
        ("\"Write prop('Price') here\"", "\"Write prop('Price') here\""),
        ("'a \\' prop(\"Price\")'", "'a \\' prop(\"Price\")'"),
        ('prop("Price tag") + myprop("Price")', 'prop("Price tag") + myprop("Price")'),
    ],
)
def test_a_new_column_name_reaches_formulas_however_they_are_written(formula, renamed):
    assert database.rename_in_formula(formula, "Price", "Cost") == renamed


def test_without_a_rollup_no_other_page_is_read(store, books):
    assert database.read(store, "Books").related == {}


def test_a_summary_leaves_out_comments():
    assert t.summary("%%ask Ana first%%\nThe plan %%or not%% is set.\n") == "The plan  is set."
