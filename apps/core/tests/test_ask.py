"""The question fallback: honest about what is not connected, grounded in the docs."""

from pathlib import Path

import pytest
from sunny_os_core.assistant.docs import DOCUMENTS, DocSearch, split, terms
from sunny_os_core.config import Settings
from sunny_os_core.container import Core
from sunny_os_core.db import Database
from sunny_os_core.hermes.base import HermesUnavailable
from sunny_os_core.hermes.fixture import FixtureHermes
from sunny_os_core.hermes.unconfigured import UnconfiguredHermes

ROOT = Path(__file__).resolve().parents[3]

DOC = """# Title

## Alarms

An alarm goes out when due.

| What | Provide |
| --- | --- |
| Home Assistant | SUNNY_OS_HOMEASSISTANT_URL |
| Weather | OPENWEATHER_API_KEY |

## Money

- Money is read only.
- Nothing is traded.
"""


def test_split_by_paragraph_row_and_item():
    found = split(DOC, "Guide")
    assert [p.title for p in found] == ["Guide / Alarms"] * 3 + ["Guide / Money"] * 2
    assert "SUNNY_OS_HOMEASSISTANT_URL" in found[1].text and "OPENWEATHER" not in found[1].text


def test_word_endings_match():
    assert terms("Reminders are held") == [*terms("reminder holding held")[:1], "held"]


def test_search_needs_most_of_the_question(tmp_path):
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "GUIDE.md").write_text(DOC, encoding="utf-8")
    search = DocSearch(tmp_path)
    assert search.search("how do I set up home assistant?")[0].title == "Guide / Alarms"
    assert search.search("what is the capital of France") == []
    assert search.search("how is it?") == []


def test_every_listed_document_ships():
    for path, _ in DOCUMENTS:
        assert (ROOT / path).is_file(), path


async def test_answers_from_the_docs_through_the_model(core):
    answer = await core.asker.ask("How do alarms and reminders work?")
    assert answer.covered and answer.by == "model" and answer.fixture
    assert answer.answer.startswith("Fixture answer")
    assert answer.sources


async def test_unknown_questions_never_reach_a_model(core, monkeypatch):
    async def refuse(*args, **kwargs):
        raise AssertionError("a model was called")

    monkeypatch.setattr(core.hermes, "oneshot", refuse)
    answer = await core.asker.ask("Who won the 1966 World Cup?")
    assert not answer.covered and answer.answer.startswith("Not connected")
    assert answer.sources == []


async def test_unbuilt_integrations_are_said_to_be_missing(core):
    answer = await core.asker.ask("Can you play music on Spotify?")
    [spotify] = [c for c in answer.connections if c.id == "spotify"]
    assert spotify.state == "not_built"
    assert "Spotify is not connected" in answer.answer


async def test_model_saying_not_covered_is_honoured(core, monkeypatch):
    async def unsure(*args, **kwargs):
        return "NOT COVERED."

    monkeypatch.setattr(core.hermes, "oneshot", unsure)
    answer = await core.asker.ask("How do alarms work?")
    assert not answer.covered and answer.by == "docs" and answer.sources == []


async def test_an_answer_using_those_words_is_kept(core, monkeypatch):
    async def answer(*args, **kwargs):
        return "Repeating alarms are not covered."

    monkeypatch.setattr(core.hermes, "oneshot", answer)
    assert (await core.asker.ask("How do alarms work?")).by == "model"


@pytest.mark.parametrize("error", [HermesUnavailable("down"), TimeoutError()])
async def test_quotes_the_docs_when_hermes_fails(core, monkeypatch, error):
    async def fail(*args, **kwargs):
        raise error

    monkeypatch.setattr(core.hermes, "oneshot", fail)
    answer = await core.asker.ask("How do alarms work?")
    assert answer.covered and answer.by == "docs" and answer.sources
    assert "Hermes did not answer" in answer.note


async def test_quotes_the_docs_when_the_budget_is_spent(core):
    core.llm.budgets["day"] = 0.0
    answer = await core.asker.ask("How do alarms work?")
    assert answer.by == "docs" and "budget" in answer.note


async def test_quotes_the_docs_without_hermes_and_names_settings(tmp_path, clock):
    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=False,
        SUNNY_OS_DATA_DIR=tmp_path,
        SUNNY_OS_VAULT_DIR=tmp_path / "vault",
    )
    real = Core(settings, clock=clock, db=Database(":memory:"), hermes=UnconfiguredHermes())
    answer = await real.asker.ask("How do I set up the Garmin watch?")
    assert answer.by == "docs" and "Hermes is not connected" in answer.note
    assert "GARMIN_EMAIL" in answer.answer


async def test_the_model_sees_states_from_core(core, monkeypatch):
    seen = []

    async def record(instructions, text, max_tokens=800):
        seen.append(text)
        return "ok"

    assert isinstance(core.hermes, FixtureHermes)
    monkeypatch.setattr(core.hermes, "oneshot", record)
    await core.capabilities.check()
    await core.asker.ask("How do I set up Home Assistant?")
    assert "Home Assistant is connected with sample data." in seen[0]


def test_route_scopes_and_limit(client, tokens, core):
    body = {"question": "How do alarms work?"}
    assert client.post("/api/ask", json=body).status_code == 401
    assert client.post("/api/ask", json=body, headers=tokens("kiosk")).status_code == 403
    assert client.post("/api/ask", json=body, headers=tokens("phone")).status_code == 403
    _, token = core.auth.create("reader", ["read"])
    reader = {"Authorization": f"Bearer {token}"}
    assert client.post("/api/ask", json=body, headers=reader).status_code == 403
    web = tokens("web")
    assert client.post("/api/ask", json=body, headers=web).status_code == 200
    assert client.post("/api/ask", json={"question": ""}, headers=web).status_code == 422
    codes = {client.post("/api/ask", json=body, headers=web).status_code for _ in range(14)}
    assert 429 in codes
