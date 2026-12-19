"""Bringing a Notion export into the workspace."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

import pytest
from sunny_os_core.pages import database, notion
from sunny_os_core.pages import text as t
from sunny_os_core.pages.store import PageRefused

from .test_databases import PNG


def number(n: int) -> str:
    return f"{n:032x}"


VAULT, PROJECTS, WING, SAILS, HOME, ITEMS = (number(n) for n in range(1, 7))

#: As Notion writes it: names cut short, spaces as %20, and everything in one wrapper folder.
EXPORT = {
    f"Private & Shared/Vault {VAULT}.md": f"""# Vault

[Projects](Vault/Projects%20{PROJECTS}.csv)

[/Home Lab](Vault/Home%20Lab%20{HOME}.md)

---

<aside>
💡

Back up **first**.

- twice
</aside>

<details>
<summary>More</summary>

Hidden words
</details>

![rack.png](Vault/rack.png)

![The rack, finished](Vault/rack.png)

See [the wing](https://www.notion.so/Wing-{WING}?pvs=21) and [Example](https://example.com/a(b)).

```
[not a link](Vault/Home%20Lab%20{HOME}.md)
```
""",
    f"Private & Shared/Vault/Home Lab {HOME}.md": "# /Home Lab\n\n---\n\nRack: no\n\n---\nEnd\n",
    "Private & Shared/Vault/rack.png": PNG,
    "Private & Shared/Vault/lost.bin": b"123",
    f"Private & Shared/Vault/Projects {PROJECTS}.csv": "Name,Status\nWing,Done\n",
    f"Private & Shared/Vault/Projects {PROJECTS}_all.csv": "\ufeffName,Status,type,Due,Cost ($),"
    "Paid,Notes\n"
    'Wing,In progress,"Build, AI","March 3, 2026 → March 9, 2026","$1,200.50",Yes,"One\nTwo"\n'
    'Boat: Sails?,Not started,Build,"March 10, 2026",$8,No,\n'
    "Bare row,Done,,,,No,\n",
    f"Private & Shared/Vault/Projects/Wing {WING}.md": "# Wing\n\nStatus: In progress\n"
    "type: Build, AI\nDue: March 3, 2026 → March 9, 2026\nCost ($): $1,200.50\nPaid: Yes\n"
    "Notes: One\nTwo\n\nStatus: this line is text.\n\n"
    f"[Sails](Boat%20Sails%20{SAILS}.md)\n",
    f"Private & Shared/Vault/Projects/Boat Sails {SAILS}.md": "# Boat: Sails?\n\n"
    "Status: Not started\ntype: Build\nDue: March 10, 2026\nCost ($): $8\nPaid: No\n",
    f"Private & Shared/Vault/Items {ITEMS}.csv": "Item,Project,Picture\n"
    f"Rope,Wing (Projects/Wing%20{WING}.md),Vault/rack.png\n",
}


def zipped(files: dict[str, str | bytes]) -> bytes:
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as archive:
        for name, data in files.items():
            archive.writestr(name, data)
    return out.getvalue()


@pytest.fixture
def store(core):
    core.pages.root.mkdir(parents=True)
    return core.pages


@pytest.fixture
def bring(store, tmp_path):
    def run(files: dict[str, str | bytes] | bytes, **options):
        file = tmp_path / "export.zip"
        file.write_bytes(files if isinstance(files, bytes) else zipped(files))
        return notion.bring_in(store, file, "You", **options)

    return run


def test_a_whole_export(store, bring):
    result = bring(EXPORT)
    assert (result.pages, result.databases, result.projects, result.files) == (8, 2, 3, 1)
    assert result.skipped == ["Vault/lost.bin is not used on any page."]

    vault = t.split(store.page("Vault").text)
    assert vault[0] == {"notion": VAULT}
    file = "files/2026-11/rack.png"
    assert vault[1] == (
        "[[projects|Projects]]\n\n[[Home Lab|-Home Lab]]\n\n---\n\n"
        "> [!note] 💡 Back up **first**.\n>\n> - twice\n\n"
        "> [!toggle]- More\n> Hidden words\n\n"
        f"![[{file}]]\n\n![[{file}|The rack, finished]]\n\n"
        "See [[Wing|the wing]] and [Example](https://example.com/a(b)).\n\n"
        f"```\n[not a link](Vault/Home%20Lab%20{HOME}.md)\n```\n"
    ).replace("|-Home Lab", "|/Home Lab")
    # A page that starts with a line across keeps its words: they are not properties.
    props, body = t.split(store.page("Vault/Home Lab").text)
    assert props == {"notion": HOME}
    assert body == "---\n\nRack: no\n\n---\nEnd\n"


def test_a_database_called_projects_joins_the_owners_own(store, bring):
    mine = "---\nstatus: active\n---\nMine, from before."
    store.create("projects", "Wing", mine, "You")
    bring(EXPORT)
    data = database.read(store, "projects")
    assert [(c.name, c.kind) for c in data.info.columns] == [
        ("status", "select"),
        ("type", "multi"),
        ("Due", "date"),
        ("Due end", "date"),
        ("Cost", "number"),
        ("Paid", "checkbox"),
        ("Notes", "text"),
    ]
    # With the word the owner's own project used.
    assert data.info.columns[0].options == ["Not started", "In progress", "active", "Done"]
    assert [v.kind for v in data.info.views] == ["table", "board", "calendar"]
    rows = {r.title: r for r in data.rows}
    assert set(rows) == {"Wing", "Wing 2", "Boat - Sails", "Bare row"}
    assert {k: v for k, v in rows["Wing 2"].props.items() if k != "notion"} == {
        "status": "In progress",
        "type": ["Build", "AI"],
        "Due": "2026-03-03",
        "Due end": "2026-03-09",
        "Cost": "1,200.50",
        "Paid": "true",
        "Notes": "One Two",
    }
    assert "Paid" not in rows["Boat - Sails"].props
    # Only the cells are taken off the top of a row's page.
    wing = t.split(store.page("projects/Wing 2").text)[1]
    assert wing == "Status: this line is text.\n\n[[Boat - Sails|Sails]]\n"
    assert store.page("projects/Wing").text == mine
    assert rows["Wing"].props["status"] == "active", "both kinds of project share one column"
    page = next(r for r in store.rows() if r.path == "projects/Wing 2")
    assert (page.project, page.status) == (True, "In progress")
    assert store.exists("projects/Wing 2/__m"), "a project has a memory page"


def test_relations_lead_to_pages_and_files_to_pictures(store, bring):
    bring(EXPORT)
    data = database.read(store, "Vault/Items")
    assert [(c.name, c.kind) for c in data.info.columns] == [
        ("Project", "page"),
        ("Picture", "text"),
    ]
    assert data.rows[0].props["Project"] == "projects/Wing"
    assert data.rows[0].props["Picture"] == "rack.png"
    assert store.page("Vault/Items/Rope").text.endswith("![[files/2026-11/rack.png]]\n")


def test_again_only_brings_what_is_new(store, bring):
    first = bring(EXPORT)
    store.move("Vault", None, "My vault", None, "You")
    store.save("projects/Wing", "Changed here.", store.page("projects/Wing").version, "You")
    store.set_props("projects/Wing", {"notion": WING}, "You")
    extra = number(99)
    again = bring({**EXPORT, f"Private & Shared/Vault/New {extra}.md": "# New\n\nHello\n"})
    assert (again.pages, again.kept) == (1, first.pages)
    assert again.roots == ["My vault/New"]
    assert store.page("projects/Wing").text.endswith("Changed here.")


def test_again_does_not_copy_files_again(store, bring):
    bring(EXPORT)
    files = sorted(p.name for p in store.root.glob("files/**/*.*"))
    extra = {f"Private & Shared/Vault/New {number(99)}.md": "# New\n\n![rack.png](rack.png)\n"}
    assert bring(EXPORT).files == 0
    assert sorted(p.name for p in store.root.glob("files/**/*.*")) == files == ["rack.png"]
    assert bring({**EXPORT, **extra}).files == 1, "a new page still brings its own"


def test_a_cell_as_long_as_an_essay_keeps_the_database(store, bring):
    essay = "word " * 40_000
    result = bring({f"Log {number(1)}_all.csv": f'Name,Mood,Text\nOne,Good,"{essay}"\nTwo,Bad,x\n'})
    assert (result.pages, result.skipped) == (3, [])
    rows = {r.title: r.props for r in database.read(store, "Log").rows}
    assert (rows["One"]["Mood"], rows["Two"]["Text"]) == ("Good", "x")
    assert essay.strip() in store.page("Log/One").text


def test_columns_that_cannot_be_read_are_named(store, bring, monkeypatch):
    monkeypatch.setattr(notion, "TEXT_FILE_LIMIT", 200_000)
    result = bring({f"Log {number(1)}.csv": f"Name,Text\nOne,{'x' * 10}\n"})
    assert result.skipped == []

    def broken(*_):
        raise notion.csv.Error("line contains NUL")

    monkeypatch.setattr(notion.csv, "reader", broken)
    result = bring({f"Diary {number(2)}.csv": "Name,Text\nOne,x\n"})
    assert result.skipped == [
        f"The columns of Diary {number(2)}.csv cannot be read: line contains NUL."
    ]


def test_a_relation_keeps_the_names_of_pages_that_were_not_exported(store, bring):
    bring(
        {
            f"Parts/Sail {number(1)}.md": "# Sail\n",
            f"Boats {number(2)}.csv": "Name,Needs\n"
            f'One,"Sail (Parts/Sail%20{number(1)}.md), Rope, long (https://www.notion.so/{number(8)})"\n'
            f"Two,Sail (Parts/Sail%20{number(1)}.md)\n"
            f"Three,Anchor (https://www.notion.so/Anchor-{number(9)}?pvs=21)\n",
        }
    )
    data = database.read(store, "Boats")
    assert data.info.columns[0].kind == "page"
    rows = {r.title: r.props.get("Needs") for r in data.rows}
    assert rows == {"One": "Parts/Sail", "Two": "Parts/Sail", "Three": None}
    assert (
        f"**Needs**: Rope, long (https://www.notion.so/{number(8)})" in store.page("Boats/One").text
    )
    assert "**Needs**: Anchor (https://" in store.page("Boats/Three").text
    assert "**Needs**" not in store.page("Boats/Two").text


def test_taking_an_import_back_leaves_the_owners_pages(store, bring):
    store.create("projects", "Mine", "", "You")
    result = bring(EXPORT)
    assert "projects" not in result.roots
    for root in result.roots:
        store.trash(root)
    left = {r.path for r in store.rows() if not r.folder_only}
    assert left == {"projects", "projects/Mine", "projects/Mine/__m"}


def test_into_a_page_of_its_own_with_nothing_mixed_in(store, bring):
    result = bring(EXPORT, into="Notion", projects=False)
    assert result.projects == 0
    assert {r.path.split("/")[0] for r in store.rows()} == {"Notion"}
    assert store.exists("Notion/Vault/Projects/Wing")


def test_parts_inside_the_zip_and_folders_with_numbers(store, bring):
    inner = zipped({f"Top {VAULT}.md": f"# Top\n\n[In](Top%20{VAULT}/In%20{HOME}.md)\n"})
    other = zipped({f"Top {VAULT}/In {HOME}.md": "# In\n"})
    bring(zipped({"Export-1-Part-1.zip": inner, "Export-1-Part-2.zip": other}))
    assert store.page("Top").text.endswith("[[In]]\n")
    assert store.exists("Top/In")


def test_names_the_vault_cannot_hold(store, bring):
    long = "A very long title " * 10
    bring(
        {
            f"a {number(1)}.md": "# CON\n",
            f"b {number(2)}.md": "# ..\n",
            f"c {number(3)}.md": f"# {long}\n\nText\n",
            f"d {number(4)}.md": "# Hermes\n",
            f"e {number(5)}.md": "# same\n",
            f"f {number(6)}.md": "# Same\n",
            f"Team/g {number(7)}.md": "# In a team\n",
        }
    )
    tops = {r.path for r in store.rows() if not r.parent}
    assert {"CON page", "Untitled", "Hermes (Notion)", "same", "Same 2", "Team"} <= tops
    cut = next(p for p in tops if p.startswith("A very long"))
    assert f"# {long.strip()}\n\nText\n" in store.page(cut).text, "the whole title is kept"


def test_pages_nested_too_deep_stay_together(store, bring):
    files = {}
    folder = ""
    for depth in range(14):
        files[f"{folder}P{depth} {number(depth + 1)}.md"] = f"# P{depth}\n\nText {depth}\n"
        folder += f"P{depth}/"
    result = bring(files)
    assert result.pages == 14
    assert not result.skipped


@pytest.mark.parametrize(
    "files",
    [b"not a zip", {"readme.txt": "hello"}, {"../../evil.md": "# Evil\n"}],
)
def test_what_is_no_export_is_refused(store, bring, files):
    with pytest.raises(PageRefused):
        bring(files)
    assert store.rows() == []
    assert not list(Path(store.root).parent.glob("**/evil*"))


@pytest.mark.parametrize(
    ("values", "read"),
    [
        (["December 18, 2026 3:05 PM (EST)"], "2026-12-18T15:05"),
        (["2026/12/18"], "2026-12-18"),
        (["12/03/2026", "12/18/2026"], "2026-12-03"),
        (["03/12/2026", "18/12/2026"], "2026-12-03"),
        (["soon", "December 18, 2026"], None),
    ],
)
def test_dates_are_read_by_the_whole_column(values, read):
    found = notion._dates(values)
    assert (found(values[0])[0] if found else None) == read


def test_the_route(client, tokens, core):
    data = zipped(EXPORT)
    sent = client.post("/api/pages/import", content=data, headers=tokens("web"))
    assert sent.status_code == 200, sent.text
    assert sent.json()["pages"] == 8
    paths = {p["path"] for p in client.get("/api/pages", headers=tokens("web")).json()["pages"]}
    assert "Vault/Home Lab" in paths
    assert client.post("/api/pages/import", content=b"x", headers=tokens("web")).status_code == 409
    assert (
        client.post("/api/pages/import", content=data, headers=tokens("kiosk")).status_code == 403
    )
