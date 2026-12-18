import json

import pytest
from sunny_os_core.fixtures.seed import seed

from .conftest import at

MORNING_LABELS = [
    "SLEEP",
    "OVERNIGHT",
    "IDEAS",
    "SUGGESTED",
    "TODAY",
    "TASKS",
    "MONEY",
    "PENDING",
    "ISSUES",
]


@pytest.fixture
async def seeded(core, clock):
    clock.set(at("2026-11-11 07:30"))
    await seed(core)
    return core


def section(debrief, label):
    return next(s for s in debrief.sections if s.label == label)


async def test_morning_format(seeded, settings):
    debrief = await seeded.debriefs.generate("morning")
    assert [s.label for s in debrief.sections] == MORNING_LABELS
    sleep = section(debrief, "SLEEP").lines[0].text
    assert "quality" in sleep and "readiness" in sleep
    assert "5 jobs ran" in section(debrief, "OVERNIGHT").lines[0].text
    assert section(debrief, "PENDING").lines[0].text == "2 extracted facts to confirm"
    text = (settings.vault_dir / "debriefs" / "2026-11-11-morning.md").read_text("utf-8")
    assert "SLEEP        " in text
    for forbidden in ("Good morning", "should", "!"):
        assert forbidden not in text


async def test_hints_never_appear_in_the_morning_debrief(seeded):
    debrief = await seeded.debriefs.generate("morning")
    text = debrief.model_dump_json()
    for hint in seeded.health.overview().hints:
        assert hint not in text


async def test_prewarmed_debrief_is_reused_for_15_minutes(seeded, clock):
    clock.set(at("2026-11-11 07:20"))
    seeded.db.put("sleep.wake_alarm", "07:30")
    assert await seeded.debriefs.prewarm() is True
    assert await seeded.debriefs.prewarm() is False
    clock.set(at("2026-11-11 07:35"))
    assert (await seeded.debriefs.generate("morning")).reused is True
    clock.set(at("2026-11-11 07:36"))
    assert (await seeded.debriefs.generate("morning")).reused is False


async def test_explicit_good_morning_at_2am(seeded, clock, client, tokens):
    clock.set(at("2026-11-12 02:00"))
    assert seeded.debriefs.index().default_mode == "night"
    response = client.post(
        "/api/debrief/request", json={"phrase": "good morning"}, headers=tokens("web")
    )
    assert response.json()["mode"] == "morning"
    assert response.json()["day"] == "2026-11-11"


async def test_missed_night_says_so_and_offers_the_jobs(core, clock):
    clock.set(at("2026-11-11 08:00"))
    debrief = await core.debriefs.generate("morning")
    card = next(line.card for line in section(debrief, "SLEEP").lines if line.card)
    assert card.title == "Sleep mode never started overnight"
    assert card.actions == ["run"]
    assert section(debrief, "OVERNIGHT").lines[0].text == "no jobs ran"
    assert await core.night.run() == 0, "unforced jobs only run while sleeping"
    assert await core.night.run(forced=True) == 6


async def test_cards_approve_dismiss_revert(seeded):
    debrief = await seeded.debriefs.generate("morning")
    block = section(debrief, "SUGGESTED").lines[0].card
    assert block and block.actions == ["approve", "dismiss"]
    approved = seeded.debriefs.act(block.id, "approve")
    assert approved.status == "approved" and approved.actions == ["revert"]
    kept = [r.path for r in seeded.pages.rows() if r.path.endswith("CAD block")]
    assert len(kept) == 1, "an approved block is an event in Sunny's own calendar"
    assert seeded.debriefs.act(block.id, "approve").status == "approved"
    assert [r.path for r in seeded.pages.rows() if r.path.endswith("CAD block")] == kept
    seeded.debriefs.act(block.id, "revert")
    assert not [r for r in seeded.pages.rows() if r.path.endswith("CAD block")]
    fact = next(line.card for line in section(debrief, "PENDING").lines if line.card)
    seeded.debriefs.act(fact.id, "approve")
    stored = seeded.debriefs.stored(seeded.clock.now().date(), "morning")
    status = {
        line.card.id: line.card.status for s in stored.sections for line in s.lines if line.card
    }
    assert status[fact.id] == "approved"


async def test_money_hidden_without_finance_scope(seeded, client, core):
    _, token = core.auth.create("reader", ["read"])
    body = client.get(
        "/api/debrief?mode=morning", headers={"Authorization": f"Bearer {token}"}
    ).json()
    assert "MONEY" not in [s["label"] for s in body["sections"]]


async def test_history_is_stored_not_regenerated(seeded, clock):
    await seeded.debriefs.generate("night")
    clock.set(at("2026-11-13 09:00"))
    old = await seeded.debriefs.generate("night", at("2026-11-11 12:00").date())
    assert old.day == "2026-11-11"
    with pytest.raises(KeyError):
        await seeded.debriefs.generate("night", at("2026-11-01 12:00").date())


def test_unanswered_check_in_is_a_missing_row(core, clock):
    clock.set(at("2026-11-11 01:30"))
    assert all(q.answer is None for q in core.checkins.data().questions)
    core.checkins.answer("migraine", "yes")
    rows = core.db.all("SELECT * FROM checkins")
    assert [(r["day"], r["question_id"]) for r in rows] == [("2026-11-10", "migraine")]
    with pytest.raises(ValueError):
        core.checkins.answer("migraine", "maybe")
    core.checkins.clear("migraine")
    assert core.db.all("SELECT * FROM checkins") == []


async def test_clear_dump_asks_nothing_and_files_nothing_unconfirmed(core, clock):
    clock.set(at("2026-11-11 21:00"))
    dump = await core.dumps.start(
        "I need to submit the lab report tomorrow. I usually focus better in the morning."
    )
    assert dump.questions == [] and dump.state == "proposal"
    assert [t.due for t in dump.tasks] == ["2026-11-12"]
    assert len(dump.facts) == 1
    assert core.tasks.open() == [] and core.db.all("SELECT * FROM facts") == []
    done = core.dumps.confirm(dump.id, [], [dump.tasks[0].id])
    assert done.state == "filed"
    assert len(core.tasks.open()) == 1 and core.db.all("SELECT * FROM facts") == []


async def test_vague_dump_asks_at_most_two_questions(core):
    dump = await core.dumps.start(
        "Fix that thing. Maybe call someone. Not sure about the thing. Sometime soon."
    )
    assert dump.state == "questions" and len(dump.questions) == 2
    after = await core.dumps.answer(dump.id, ["I need to email Sam", ""])
    assert after.state == "proposal"


async def test_question_cap_holds_whatever_the_model_says(core, monkeypatch):
    async def chatty(instructions, text, max_tokens=800):
        return json.dumps({"summary": "s", "questions": ["a", "b", "c", "d"]})

    monkeypatch.setattr(core.hermes, "oneshot", chatty)
    assert len((await core.dumps.start("x")).questions) == 2
