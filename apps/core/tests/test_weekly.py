"""The Sunday check."""

import logging

from sunny_os_core.weekly import ProblemLog, last_slot, note_unanswered

from .conftest import at


def section(report, title):
    return next(s for s in report.sections if s.title == title)


def test_the_slot_is_the_last_sunday_at_four():
    assert last_slot(at("2026-11-15 03:59")) == at("2026-11-08 04:00")
    assert last_slot(at("2026-11-15 04:00")) == at("2026-11-15 04:00")
    assert last_slot(at("2026-11-21 23:00")) == at("2026-11-15 04:00")


async def test_runs_once_a_week_and_alerts_only_when_there_is_something(core, clock):
    said = []
    core.weekly.alert = said.append
    core.weekly.vault.mkdir(parents=True)
    clock.set(at("2026-11-15 04:00"))
    assert await core.weekly.run_if_due() is True
    assert await core.weekly.run_if_due() is False
    assert core.weekly.latest().to_look_at == 0 and said == []
    note_unanswered(core.db, clock, "what is on mars")
    clock.set(at("2026-11-22 04:00"))
    assert await core.weekly.run_if_due() is True
    assert said == ["Weekly check: 1 thing to look at. See Settings."]


async def test_logged_problems_are_counted_and_scrubbed(core):
    core.capabilities.secrets = ["sekrit-value"]
    logger = logging.getLogger("test.weekly")
    handler = ProblemLog(core.db, core.clock, core.capabilities.scrub)
    logger.addHandler(handler)
    try:
        logger.info("not kept")
        for _ in range(2):
            logger.warning("could not reach %s", "sekrit-value")
    finally:
        logger.removeHandler(handler)
    found = section(await core.weekly.run(), "Errors and warnings")
    assert found.items == ["2 × warning in test.weekly: could not reach [redacted]"]


async def test_the_vault_is_checked_and_the_report_saved_there(core):
    vault = core.weekly.vault
    (vault / "Hermes").mkdir(parents=True)
    (vault / "Hermes" / "skill.md").write_text("[[ -f x ]] [[nowhere]]")
    (vault / "Home.md").write_text("[[Real]] [[Missing|label]] ![[photo.png]] `[[code]]`")
    (vault / "Real.md").write_text("here")
    (vault / "Blank.md").write_text("  ")
    report = await core.weekly.run()
    assert sorted(section(report, "Vault").items) == [
        "Broken link in Home.md: Missing",
        "Empty note: Blank.md",
    ]
    saved = (vault / report.file).read_text("utf-8")
    assert report.file == "Health checks/2026-11-10.md" and "## Vault" in saved
    # The report quotes the broken link, and is not itself read as having one.
    assert section(await core.weekly.run(), "Vault").items == section(report, "Vault").items


async def test_a_link_with_a_folder_must_match_where_the_note_is(core):
    vault = core.weekly.vault
    (vault / "Work" / "Plans").mkdir(parents=True)
    (vault / "Real.md").write_text("here")
    (vault / "Work" / "Plans" / "May.md").write_text("[[../../Real]] [[./May]] [[../Gone]]")
    (vault / "Home.md").write_text(
        "[[Work/Plans/May]] [[Plans/May.md]] [[/Real]] [[Missing/Real]] [[ans/May]]"
    )
    assert sorted(section(await core.weekly.run(), "Vault").items) == [
        "Broken link in Home.md: Missing/Real",
        "Broken link in Home.md: ans/May",
        "Broken link in Work/Plans/May.md: ../Gone",
    ]


async def test_files_the_notes_copy_could_not_fetch_are_listed(core):
    core.weekly.vault.mkdir(parents=True)
    core.db.put("notes.state", {"failed": ["skills/one.md"], "error": None})
    found = section(await core.weekly.run(), "Vault")
    assert found.items == ["Not copied from Hermes: skills/one.md"]


async def test_a_question_without_an_answer_is_kept(core):
    await core.asker.ask("zzzqx vvvbn qqqzz")
    found = section(await core.weekly.run(), "Questions with no answer")
    assert found.items == ["zzzqx vvvbn qqqzz"]


def test_a_kiosk_cannot_read_or_run_it(client, tokens):
    assert client.get("/api/weekly-check", headers=tokens("kiosk")).status_code == 403
    assert client.post("/api/weekly-check", headers=tokens("kiosk")).status_code == 403
