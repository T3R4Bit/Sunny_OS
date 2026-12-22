"""Pages as markdown files: saving, merging, links, moving, trash, versions and outside changes."""

from __future__ import annotations

import os

import pytest
from sunny_os_core.db import Database
from sunny_os_core.pages import text as t
from sunny_os_core.pages.paths import PathRefused, check, clean_name, file_of
from sunny_os_core.pages.store import PageMissing, PageRefused, PageStore, digest, section_end


@pytest.fixture
def store(tmp_path, clock) -> PageStore:
    root = tmp_path / "vault"
    root.mkdir()
    return PageStore(Database(":memory:"), clock, root)


def put(store: PageStore, path: str, text: str) -> None:
    """Writes a file the way another program would, with a time of its own."""
    file = store.root / f"{path}.md"
    file.parent.mkdir(parents=True, exist_ok=True)
    before = file.stat().st_mtime_ns if file.exists() else 0
    file.write_text(text, encoding="utf-8")
    if before:
        os.utime(file, ns=(before + 10**9, before + 10**9))


# ── text ──────────────────────────────────────────────────────────────────────


def test_properties_are_read_as_text_and_changed_in_place():
    page = "---\nstatus: active\n# mine\ntags:\n  - a\n  - b\ndue: 2026-12-20\n---\nBody\n"
    props, body = t.split(page)
    assert props == {"status": "active", "tags": ["a", "b"], "due": "2026-12-20"}
    assert body == "Body\n"
    changed = t.with_props(page, {"status": "done", "tags": None, "where": "Room: 4"})
    assert changed == ('---\nstatus: done\n# mine\ndue: 2026-12-20\nwhere: "Room: 4"\n---\nBody\n')
    assert t.split(changed)[0]["where"] == "Room: 4"
    assert t.with_props("Body", {"a": "b"}) == "---\na: b\n---\nBody"
    assert t.with_props("---\na: b\n---\nBody", {"a": None}) == "Body"


@pytest.mark.parametrize(
    "block",
    [
        "a: [1, 2",
        "a: &x [b]\nc: *x",
        "!!python/object/apply:os.system ['echo hi']",
        "- just\n- a list",
    ],
)
def test_a_property_block_that_is_not_plain_holds_nothing(block):
    props, body = t.split(f"---\n{block}\n---\nBody")
    assert not [v for v in props.values() if not isinstance(v, str | list)]
    assert body == "Body"
    if "*x" in block:
        assert props == {}, "aliases could expand without end"


def test_summary_is_the_first_writing_without_markdown():
    assert t.summary("# Title\n\n- [ ] Call **Ana** about [[notes/Trip|the trip]]\n") == (
        "Call Ana about the trip"
    )
    assert t.summary("```\ncode\n```\n\n---\n") == ""
    assert len(t.summary("word " * 100)) <= t.SUMMARY_LIMIT
    assert t.summary("## Ingredients\n\n-\n\n## Steps\n\n1.\n\nSimmer.\n") == "Simmer."


def test_links_in_code_are_not_links():
    page = "[[One]] `[[Two]]`\n```\n[[Three]]\n```\n[[One#Part|x]]"
    assert t.links(page) == ["One"]
    assert t.relink(page, {"One": "1", "Two": "2", "Three": "3"}.get) == (
        "[[1]] `[[Two]]`\n```\n[[Three]]\n```\n[[1#Part|x]]"
    )


def test_merge_keeps_both_sides_or_refuses():
    base = "one\ntwo\nthree\nfour\n"
    assert t.merge(base, "ONE\ntwo\nthree\nfour\n", "one\ntwo\nthree\nfour\nfive\n") == (
        "ONE\ntwo\nthree\nfour\nfive\n"
    )
    assert t.merge(base, "one\nthree\nfour\n", "one\ntwo\nthree\nFOUR\n") == "one\nthree\nFOUR\n"
    same = "one\n2\nthree\nfour\n"
    assert t.merge(base, same, same) == same
    assert t.merge(base, "one\n2\nthree\nfour\n", "one\nzwei\nthree\nfour\n") is None
    assert t.merge(base, base + "mine\n", base + "theirs\n") is None
    assert t.merge("a\n", "a", "a\nb\n") is None, "two lines must not run together"
    both = t.merge(base, "ONE\ntwo\nthree\nFOUR\n", "one\ntwo\nthree\nFOUR\n")
    assert both == "ONE\ntwo\nthree\nFOUR\n", "the same change on both sides counts once"


# ── paths ─────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "path",
    [
        "../secret",
        "notes/../../secret",
        ".trash/x",
        "notes/.hidden",
        "C:/Windows/x",
        "notes/a\x00b",
        "con",
        "notes/__d",
        "__m",
        "a/" * 12 + "x",
        "",
        "notes//x",
        "notes/x|y",
    ],
)
def test_paths_that_could_leave_the_vault_are_refused(path, store):
    with pytest.raises(PathRefused):
        check(path)
    with pytest.raises((PathRefused, PageMissing)):
        store.page(path)


def test_names_keep_their_spelling():
    assert clean_name("  Café   notes ") == "Café notes"
    assert check("/projects/One.md") == "projects/One"
    assert check("projects/One/__m") == "projects/One/__m"


def test_a_folder_that_links_out_of_the_vault_is_not_followed(store, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.md").write_text("secret", encoding="utf-8")
    try:
        (store.root / "way").symlink_to(outside, target_is_directory=True)
    except OSError:
        pytest.skip("links need a right this account does not have")
    store.scan()
    assert store.rows() == []
    with pytest.raises(PathRefused):
        file_of(store.root, "way/secret")
    with pytest.raises(PathRefused):
        store.create("way", "new", "x", "You")


# ── pages ─────────────────────────────────────────────────────────────────────


def test_a_page_is_a_markdown_file(store):
    page = store.create("notes", "First", "Hello *there*\n", "You")
    assert (store.root / "notes/First.md").read_text("utf-8") == "Hello *there*\n"
    assert (page.path, page.title, page.summary, page.author) == (
        "notes/First",
        "First",
        "Hello there",
        "You",
    )
    with pytest.raises(PageRefused, match="already"):
        store.create("Notes", "first", "", "You")
    assert store.create("NOTES", "Second", "", "You").path == "notes/Second", "one folder, not two"


def test_a_project_gets_a_memory_page_that_comes_last(store):
    store.create("projects", "Boat", "---\nstatus: active\n---\nBuild it.\n", "You")
    store.create("projects/Boat", "Zinc", "", "You")
    rows = [(r.path, r.title, r.project, r.status) for r in store.rows()]
    assert rows == [
        ("projects", "projects", False, ""),
        ("projects/Boat", "Boat", True, "active"),
        ("projects/Boat/Zinc", "Zinc", False, ""),
        ("projects/Boat/__m", "Memory", False, ""),
    ]
    contents = (store.root / "projects/__d.md").read_text("utf-8")
    assert "- [[projects/Boat|Boat]] (2 pages inside): Build it." in contents


def test_saving_from_an_old_version_merges(store):
    page = store.create("", "List", "a\nb\nc\n", "You")
    store.save("List", "A\nb\nc\n", page.version, "Sunny")
    saved = store.save("List", "a\nb\nc\nd\n", page.version, "You")
    assert saved.merged and saved.copy_path is None
    assert saved.page.text == "A\nb\nc\nd\n"


def test_saving_over_the_same_lines_keeps_both_texts(store):
    page = store.create("", "List", "a\n", "You")
    store.save("List", "theirs\n", page.version, "Sunny")
    saved = store.save("List", "mine\n", page.version, "You")
    assert saved.page.text == "theirs\n"
    assert saved.copy_path == "List (other version 2026-11-10 12.00)"
    assert store.page(saved.copy_path).text == "mine\n"
    again = store.save("List", "unknown base\n", "0" * 32, "You")
    assert again.copy_path and store.page(again.copy_path).text == "unknown base\n"


def test_changes_made_outside_are_found_and_merged_with(store, clock):
    page = store.create("notes", "Plan", "one\ntwo\n", "You")
    put(store, "notes/Plan", "one\ntwo\nthree from Obsidian\n")
    assert store.scan() == {"notes/Plan"}
    assert store.scan() == set()
    saved = store.save("notes/Plan", "ONE\ntwo\n", page.version, "You")
    assert saved.page.text == "ONE\ntwo\nthree from Obsidian\n"
    assert [v.author for v in store.versions("notes/Plan")] == ["You", "outside Sunny OS", "You"]


def test_a_change_not_scanned_yet_is_not_overwritten(store):
    page = store.create("", "Plan", "one\n", "You")
    put(store, "Plan", "one\nfrom Obsidian\n")
    saved = store.save("Plan", "mine\n", page.version, "You")
    assert saved.merged and saved.page.text == "mine\nfrom Obsidian\n"
    put(store, "Plan", "rewritten in Obsidian\n")
    again = store.save("Plan", "also rewritten\n", saved.page.version, "You")
    assert again.page.text == "rewritten in Obsidian\n"
    assert store.page(again.copy_path).text == "also rewritten\n"


def test_files_removed_outside_leave_the_list(store):
    store.create("notes", "Gone", "x", "You")
    (store.root / "notes/Gone.md").unlink()
    with pytest.raises(PageMissing):
        store.page("notes/Gone")
    assert store.scan() == {"notes/Gone"}
    assert store.search("x") == []


def test_unreadable_and_hidden_files_are_left_alone(store):
    (store.root / ".obsidian").mkdir()
    (store.root / ".obsidian/app.md").write_text("no", encoding="utf-8")
    (store.root / "bad.md").write_bytes(b"\xff\xfe\x00")
    (store.root / "win.md").write_bytes(b"a\r\nb\r\n")
    store.scan()
    assert [r.path for r in store.rows()] == ["win"]
    assert store.page("win").text == "a\nb\n"
    assert (store.root / "bad.md").read_bytes() == b"\xff\xfe\x00"


def test_search_finds_words_titles_and_unfinished_words(store):
    store.create("notes", "Carbon", "How to lay up a wing.\n", "You")
    store.create("notes", "Wing", "Nothing else.\n", "You")
    assert [h.path for h in store.search("wing")] == ["notes/Wing", "notes/Carbon"]
    assert [h.path for h in store.search("lay wi")] == ["notes/Carbon"]
    for odd in ('"', "wing AND (", "title:x OR", "*", ""):
        store.search(odd)


def test_generated_folders_can_be_read_but_not_changed(store):
    put(store, "Hermes/default/SOUL", "Be kind.\n")
    store.scan()
    page = store.page("Hermes/default/SOUL")
    assert page.read_only
    for change in (
        lambda: store.save(page.path, "x", page.version, "You"),
        lambda: store.create("hermes", "New", "", "You"),
        lambda: store.move(page.path, "notes", None, None, "You"),
        lambda: store.trash("Hermes"),
    ):
        with pytest.raises(PageRefused):
            change()
    assert not (store.root / "Hermes/__d.md").exists()


# ── moving and links ──────────────────────────────────────────────────────────


def test_renaming_takes_links_children_versions_and_todos_along(core, store):
    store = core.pages
    store.root.mkdir(parents=True)
    store.create(
        "projects", "Boat", "See [[Sails]] and [[projects/Boat/Sails#Cut|the cut]].", "You"
    )
    store.create("projects/Boat", "Sails", "Back to [[Boat]].", "You")
    store.create("notes", "Log", "[[Boat]] `[[Boat]]` [[boat|My boat]]", "You")
    task = core.tasks.add("Buy rope", None, project="projects/Boat")

    assert store.move("projects/Boat", None, "Ship", None, "You") == "projects/Ship"
    assert store.page("notes/Log").text == "[[Ship]] `[[Boat]]` [[Ship|My boat]]"
    assert store.page("projects/Ship").text == ("See [[Sails]] and [[Sails#Cut|the cut]].")
    assert store.page("projects/Ship/Sails").text == "Back to [[Ship]]."
    assert store.page("projects/Ship/Sails").backlinks == ["projects/Ship"]
    assert core.tasks.get(task).project == "projects/Ship"
    assert store.versions("projects/Ship")
    assert not (store.root / "projects/Boat.md").exists()
    assert not (store.root / "projects/Boat").exists()


def test_a_link_goes_to_the_nearest_page_and_keeps_its_path_when_names_clash(store):
    store.create("a", "Note", "A", "You")
    store.create("b", "Note", "B", "You")
    store.create("b", "From", "[[Note]]", "You")
    assert store.page("b/Note").backlinks == ["b/From"]
    store.move("b/Note", "c", None, None, "You")
    assert store.page("b/From").text == "[[c/Note]]", "the bare name would now mean a/Note"


def test_moves_that_make_no_sense_are_refused(store):
    store.create("a", "One", "", "You")
    store.create("a/One", "Two", "", "You")
    with pytest.raises(PageRefused, match="into itself"):
        store.move("a/One", "a/One/Two", None, None, "You")
    store.create("", "Two", "", "You")
    with pytest.raises(PageRefused, match="already"):
        store.move("a/One/Two", "", None, None, "You")
    assert store.move("a/One", None, "ONE", None, "You") == "a/ONE", "capitals alone may change"


def test_the_owners_order_is_kept_in_the_contents_file(store):
    for name in ("Alpha", "Beta", "Gamma"):
        store.create("notes", name, "", "You")
    store.move("notes/Gamma", None, None, "Alpha", "You")

    def names() -> list[str]:
        return [r.title for r in store.rows() if r.parent == "notes"]

    assert names() == ["Gamma", "Alpha", "Beta"]
    store.create("notes", "Aaa", "", "You")
    assert names() == ["Gamma", "Alpha", "Beta", "Aaa"], "new pages go after the ordered ones"
    store.move("notes/Gamma", None, None, "", "You")
    assert names()[-1] == "Gamma"
    assert "order:" in (store.root / "notes/__d.md").read_text("utf-8")


def test_an_order_changed_outside_is_noticed(store):
    for name in ("Alpha", "Beta"):
        store.create("notes", name, "", "You")
    store.move("notes/Beta", None, None, "Alpha", "You")
    assert [r.title for r in store.rows() if r.parent == "notes"] == ["Beta", "Alpha"]
    put(store, "notes/__d", '---\norder: ["Alpha", "Beta"]\n---\n')
    store.scan()
    assert [r.title for r in store.rows() if r.parent == "notes"] == ["Alpha", "Beta"]


# ── trash and versions ────────────────────────────────────────────────────────


def test_trash_moves_everything_and_restore_brings_it_back(store):
    store.create("", "Trip", "Plan", "You")
    store.create("Trip", "Day 1", "Walk", "You")
    ref = store.trash("Trip")
    assert store.rows() == [] and store.search("walk") == []
    (item,) = store.trashed()
    assert (item.title, item.pages, item.id) == ("Trip", 2, ref)
    store.create("", "Trip", "Another", "You")
    assert [v.size for v in store.versions("Trip")] == [7], "a new page has its own versions"
    with pytest.raises(PageRefused):
        store.restore(ref)
    store.trash("Trip")
    assert store.restore(ref) == "Trip"
    assert store.page("Trip").text == "Plan" and store.page("Trip/Day 1").text == "Walk"
    assert [v.size for v in store.versions("Trip")] == [4]
    with pytest.raises(PageMissing):
        store.restore("../../etc")


def test_a_folder_without_a_page_survives_the_trash_whole(store):
    store.create("stuff", "One", "1", "You")
    store.create("stuff/deep", "Two", "2", "You")
    ref = store.trash("stuff")
    (item,) = store.trashed()
    assert (item.path, item.pages) == ("stuff", 2)
    store.restore(ref)
    assert store.page("stuff/One").text == "1" and store.page("stuff/deep/Two").text == "2"


def test_saves_in_one_sitting_are_one_version(store, clock):
    page = store.create("", "Draft", "1", "You")
    clock.advance(minutes=30)
    for text in ("12", "123", "1234"):
        page = store.save("Draft", text, page.version, "You").page
        clock.advance(seconds=5)
    assert [v.size for v in store.versions("Draft")] == [4, 1]
    store.save("Draft", "by sunny", page.version, "Sunny")
    assert [v.author for v in store.versions("Draft")] == ["Sunny", "You", "You"]
    # The in-between saves still serve a device that was offline, for two weeks.
    assert store.db.one("SELECT 1 AS x FROM page_history WHERE hash = ?", (digest("12"),))
    clock.advance(days=15)
    store.prune()
    assert not store.db.one("SELECT 1 AS x FROM page_history WHERE hash = ?", (digest("12"),))
    assert [v.size for v in store.versions("Draft")] == [8, 4, 1]


# ── edits an agent makes ──────────────────────────────────────────────────────


def test_replace_needs_exactly_one_match(store):
    store.create("", "P", "cat dog cat\n", "You")
    assert store.replace("P", "dog", "bird", "Sunny").page.text == "cat bird cat\n"
    with pytest.raises(PageRefused, match="2 times"):
        store.replace("P", "cat", "x", "Sunny")
    with pytest.raises(PageRefused, match="not on the page"):
        store.replace("P", "cow", "x", "Sunny")


def test_append_goes_under_its_heading(store):
    store.create("", "P", "# P\n\n## Next\n\n- one\n\n## Later\n\ntext\n", "You")
    page = store.append("P", "- two", "next", "Sunny").page
    assert page.text == "# P\n\n## Next\n\n- one\n- two\n\n## Later\n\ntext\n"
    assert store.append("P", "End.", "", "Sunny").page.text.endswith("text\n\nEnd.\n")
    assert store.append("P", "New", "Other", "Sunny").page.text.endswith("\n\n## Other\n\nNew\n")
    store.create("", "Empty", "", "You")
    assert store.append("Empty", "x", "", "Sunny").page.text == "x\n"


def test_a_heading_inside_code_is_not_a_heading():
    assert section_end(["```", "# Not", "```"], "Not") is None
    assert section_end(["# A", "```", "# B", "```"], "A") == 4


# ── routes ────────────────────────────────────────────────────────────────────


def test_routes(client, core, tokens):
    owner, reader, kiosk = (
        tokens("web"),
        {"Authorization": f"Bearer {core.auth.create('r', ['read'])[1]}"},
        tokens("kiosk"),
    )
    made = client.post("/api/pages", json={"parent": "notes", "title": "A/B"}, headers=owner)
    assert made.status_code == 409 and "cannot contain" in made.json()["detail"]
    made = client.post("/api/pages", json={"parent": "notes", "title": "Hi"}, headers=owner)
    page = made.json()
    assert page["path"] == "notes/Hi"
    body = {"path": "notes/Hi", "text": "Hello", "base": page["version"]}
    assert client.put("/api/pages/item", json=body, headers=reader).status_code == 403
    saved = client.put("/api/pages/item", json=body, headers=owner).json()
    assert saved["page"]["text"] == "Hello" and not saved["merged"]
    got = client.get("/api/pages/item", params={"path": "notes/Hi"}, headers=reader)
    assert got.json()["author"] == "You"
    for path in ("/api/pages", "/api/pages/item?path=notes/Hi", "/api/pages/search?q=hello"):
        assert client.get(path, headers=kiosk).status_code == 403, path
        assert client.get(path).status_code == 401, path
    missing = client.get("/api/pages/item", params={"path": "../x"}, headers=owner)
    assert missing.status_code in (404, 409)
    ref = client.post("/api/pages/trash", json={"path": "notes/Hi"}, headers=owner).json()
    assert client.get("/api/pages/trash", headers=owner).json()["pages"][0]["title"] == "Hi"
    assert client.post("/api/pages/restore", json=ref, headers=owner).json()["path"] == "notes/Hi"


def test_open_clients_hear_about_a_change(client, core, tokens):
    owner = tokens("web")
    with client.websocket_connect("/api/ws", headers=owner) as ws:
        ws.receive_json()
        client.post("/api/pages", json={"title": "Live"}, headers=owner)
        for _ in range(60):
            message = ws.receive_json()
            if message["type"] == "pages":
                break
        assert message["data"] == {
            "paths": ["Live"],
            "moved": {},
            "gone": [],
            "by": {},
            "categories": False,
        }


def test_news_tells_moved_pages_from_gone_ones_and_late_saves_arrive(store):
    page = store.create("", "Old", "a\n", "You")
    store.create("", "Other", "", "You")
    store.take_news()
    store.move("Old", None, "New", None, "You")
    news = store.take_news()
    assert (news.paths, news.moved, news.gone, news.by) == (["New"], {"Old": "New"}, [], {})
    # A phone that has not heard of the rename yet.
    assert store.save("Old", "a\nb\n", page.version, "You").page.path == "New"
    store.trash("Other")
    news = store.take_news()
    assert (news.paths, news.moved, news.gone) == (["New"], {}, ["Other"])
    store.append("New", "c", "", "Sunny")
    assert store.take_news().by == {"New": "Sunny"}
    store.move("New", None, "Old", None, "You")
    assert store.page("New").path == "Old" and store.page("Old").path == "Old"
