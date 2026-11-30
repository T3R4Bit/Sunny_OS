"""Hermes's notes copied into the vault."""

import httpx
from sunny_os_core.hermes.base import HermesUnavailable, Note, NotesRead
from sunny_os_core.hermes.real import RealHermes
from sunny_os_core.notes import HermesNotes


class Source:
    def __init__(self, *reads):
        self.reads = list(reads)

    async def notes(self):
        found = self.reads.pop(0)
        if isinstance(found, Exception):
            raise found
        return found


def copier(core, tmp_path, *reads, secrets=()):
    return HermesNotes(core.db, core.clock, Source(*reads), tmp_path, list(secrets))


async def test_notes_stay_inside_the_folder_and_secrets_are_removed(core, tmp_path):
    read = NotesRead(
        [
            Note("default", ("SOUL",), "key sekrit-value here"),
            Note("..", ("Skills", "../../outside"), "x"),
        ]
    )
    found = await copier(core, tmp_path, read, secrets=["sekrit-value"]).sync()
    assert found.files == 2 and found.error is None
    assert (tmp_path / "Hermes/default/SOUL.md").read_text() == "key [redacted] here"
    written = [p for p in tmp_path.rglob("*.md")]
    assert all(p.is_relative_to(tmp_path / "Hermes") for p in written)


async def test_removed_notes_go_only_after_a_complete_read(core, tmp_path):
    two = NotesRead([Note("default", ("SOUL",), "a"), Note("default", ("MEMORY",), "b")])
    partial = NotesRead([Note("default", ("SOUL",), "a")], failed=["default/MEMORY"])
    one = NotesRead([Note("default", ("SOUL",), "c")])
    notes = copier(core, tmp_path, two, partial, HermesUnavailable("down"), one)
    mine = tmp_path / "Hermes" / "mine.md"
    await notes.sync()
    mine.write_text("keep me")
    memory = tmp_path / "Hermes/default/MEMORY.md"
    assert (await notes.sync()).failed == ["default/MEMORY"] and memory.exists()
    assert (await notes.sync()).error == "down" and memory.exists()
    await notes.sync()
    assert not memory.exists() and mine.read_text() == "keep me"
    assert (tmp_path / "Hermes/default/SOUL.md").read_text() == "c"


async def test_copied_at_most_hourly(core, clock, tmp_path):
    notes = copier(core, tmp_path, NotesRead(), NotesRead())
    assert await notes.sync_if_due() is True
    clock.advance(minutes=59)
    assert await notes.sync_if_due() is False
    clock.advance(minutes=1)
    assert await notes.sync_if_due() is True


async def test_real_hermes_is_only_read(clock):
    seen = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request.method)
        path = request.url.path
        if path == "/api/profiles":
            return httpx.Response(200, json={"profiles": [{"name": "default", "path": "/h"}]})
        if path == "/api/profiles/default/soul":
            return httpx.Response(200, json={"content": "soul", "exists": True})
        if path == "/api/fs/read-text":
            if request.url.params["path"].endswith("USER.md"):
                return httpx.Response(404)
            return httpx.Response(200, json={"text": "memory", "binary": False})
        if path == "/api/skills":
            return httpx.Response(200, json=[{"name": "a"}, {"name": "b"}])
        if request.url.params["name"] == "b":
            return httpx.Response(500)
        return httpx.Response(200, json={"content": "skill a"})

    http = httpx.AsyncClient(base_url="http://hermes.test", transport=httpx.MockTransport(answer))
    hermes = RealHermes("http://hermes.test", "t" * 32, ["default", "absent"], clock, http)
    read = await hermes.notes()
    assert set(seen) == {"GET"}
    assert {"/".join(n.path) for n in read.notes} == {"SOUL", "MEMORY", "Skills/a"}
    assert read.failed == ["default/Skills/b"]


def test_only_an_admin_sees_or_starts_a_copy(client, tokens):
    for preset in ("kiosk", "phone"):
        device = tokens(preset)
        assert client.get("/api/hermes/notes", headers=device).status_code == 403
        assert client.post("/api/hermes/notes", headers=device).status_code == 403
    made = client.post("/api/hermes/notes", headers=tokens("web"))
    assert made.status_code == 200 and made.json()["files"] == 3
