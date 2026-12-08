import asyncio

from sunny_os_core.hermes.base import ScheduledJob


def run(core, *jobs):
    async def listing():
        return list(jobs)

    core.job_notices.hermes.scheduled = listing
    asyncio.run(core.job_notices.check())
    rows = core.db.all("SELECT tier, body FROM deliveries ORDER BY id")
    return [(row["tier"], row["body"]) for row in rows]


def job(ran=None, failed=False):
    return ScheduledJob("j1", "Nightly review", "2026-12-09T03:15:00", None, ran, failed)


def test_only_new_runs_are_announced(core):
    assert run(core, job("monday")) == []
    assert run(core, job("monday")) == []
    assert run(core, job("tuesday")) == [("info", "Nightly review: finished.")]


def test_a_failed_run_is_important(core):
    assert run(core, job()) == []
    assert run(core, job("monday", failed=True)) == [("important", "Nightly review: failed.")]
