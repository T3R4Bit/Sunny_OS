"""The compute queue: ordering, starvation, cancellation, budgets and night time limits."""

import asyncio

import pytest
from sunny_os_core import compute
from sunny_os_core.adapters.voice import Speech
from sunny_os_core.compute import ComputeQueue, QueueFull, WorkTimer
from sunny_os_core.config import Settings
from sunny_os_core.container import Core
from sunny_os_core.db import Database
from sunny_os_core.hermes.unconfigured import UnconfiguredHermes
from sunny_os_core.night import jobs
from sunny_os_core.spend import BudgetExceeded

from .conftest import at


async def settle() -> None:
    """Lets everything that can move, move."""
    for _ in range(20):
        await asyncio.sleep(0)


async def until(condition, seconds: float = 2.0) -> None:
    async with asyncio.timeout(seconds):
        while not condition():  # noqa: ASYNC110 - polls state with no event to await
            await asyncio.sleep(0.005)


class Work:
    """Calls that start in the queue's order and finish only when released."""

    def __init__(self, queue: ComputeQueue, lane: str = "model") -> None:
        self.queue = queue
        self.lane = lane
        self.started: list[str] = []
        self.finished: list[str] = []
        self.gates: dict[str, asyncio.Event] = {}

    def add(self, name: str, priority: str, lane: str = "", **options) -> asyncio.Task:
        gate = self.gates[name] = asyncio.Event()

        async def run() -> str:
            self.started.append(name)
            await gate.wait()
            self.finished.append(name)
            return name

        return asyncio.create_task(
            self.queue.run(lane or self.lane, priority, name, run, **options)
        )

    async def release(self, name: str) -> None:
        self.gates[name].set()
        await settle()

    async def drain(self) -> None:
        """Releases whatever is running until nothing is left."""
        while len(self.finished) < len(self.started):
            await self.release(next(n for n in self.started if n not in self.finished))


def names(queue: ComputeQueue, state: str, lane: str = "model") -> list[str]:
    found = next(item for item in queue.snapshot() if item["name"] == lane)
    return [entry["kind"] for entry in found[state]]


@pytest.fixture
def queue(clock):
    made = ComputeQueue(clock)
    made.add_lane("model")
    made.add_lane("speech")
    return made


# ── ordering ──────────────────────────────────────────────────────────────────


async def test_highest_class_first_then_arrival(queue):
    work = Work(queue)
    work.add("running", "later")
    for name, priority in (
        ("later", "later"),
        ("soon", "soon"),
        ("now 1", "now"),
        ("now 2", "now"),
    ):
        work.add(name, priority)
    await settle()
    # A running call is not interrupted for a more urgent one.
    assert work.started == ["running"]
    assert names(queue, "waiting") == ["now 1", "now 2", "soon", "later"]
    await work.release("running")
    await work.drain()
    assert work.started == ["running", "now 1", "now 2", "soon", "later"]
    assert names(queue, "running") == names(queue, "waiting") == []


async def test_a_new_now_call_goes_next(queue):
    work = Work(queue)
    work.add("running", "later")
    work.add("waiting", "later")
    await settle()
    work.add("urgent", "now")
    await settle()
    await work.release("running")
    assert work.started == ["running", "urgent"]
    await work.drain()


async def test_waiting_low_priority_work_is_not_starved(queue):
    work = Work(queue)
    work.add("running", "now")
    work.add("later", "later")
    for index in range(10):
        work.add(f"now {index}", "now")
    await settle()
    await work.release("running")
    await work.drain()
    assert work.started.index("later") == 1 + compute.STARVE_AFTER
    # One turn only: urgent work carries on afterwards.
    assert work.started[-1] == "now 9"


async def test_a_steady_stream_cannot_starve_two_classes(queue):
    work = Work(queue)
    work.add("running", "now")
    work.add("later", "later")
    work.add("soon", "soon")
    for index in range(20):
        work.add(f"now {index}", "now")
    await settle()
    await work.release("running")
    await work.drain()
    assert work.started.index("later") < work.started.index("soon") <= 2 * compute.STARVE_AFTER + 2


async def test_concurrency_and_separate_lanes(clock):
    queue = ComputeQueue(clock)
    queue.add_lane("model", 2)
    queue.add_lane("speech")
    work = Work(queue)
    for name in ("one", "two", "three"):
        work.add(name, "later")
    work.add("spoken", "now", lane="speech")
    await settle()
    # Speech does not wait behind model calls.
    assert work.started == ["one", "two", "spoken"]
    assert names(queue, "waiting") == ["three"]
    for name in ("one", "two", "three", "spoken"):
        await work.release(name)
    assert len(work.finished) == 4


# ── cancellation and limits ───────────────────────────────────────────────────


async def test_a_cancelled_waiter_leaves_cleanly(queue):
    work = Work(queue)
    work.add("running", "now")
    gone = work.add("gone", "now")
    work.add("next", "now")
    await settle()
    gone.cancel()
    await settle()
    assert gone.cancelled() and names(queue, "waiting") == ["next"]
    await work.release("running")
    await work.drain()
    assert work.started == ["running", "next"]


async def test_cancelled_as_its_turn_arrives_frees_the_slot(queue):
    work = Work(queue)
    first = work.add("running", "now")
    gone = work.add("gone", "now")
    work.add("next", "now")
    await settle()
    work.gates["running"].set()
    await first
    gone.cancel()
    await settle()
    await work.drain()
    assert "next" in work.finished and names(queue, "running") == []


async def test_a_running_call_outlives_its_caller_and_keeps_its_slot(queue):
    work = Work(queue)
    gone = work.add("running", "now")
    work.add("next", "now")
    await settle()
    gone.cancel()
    await settle()
    assert gone.cancelled()
    assert work.started == ["running"] and names(queue, "running") == ["running"]
    await work.release("running")
    assert work.finished == ["running"] and work.started == ["running", "next"]
    await work.drain()


async def test_a_failed_call_frees_the_slot(queue):
    async def fails():
        raise ValueError("no")

    with pytest.raises(ValueError):
        await queue.run("model", "now", "fails", fails)
    work = Work(queue)
    work.add("next", "now")
    await settle()
    assert work.started == ["next"]
    await work.drain()


async def test_a_call_that_never_returns_is_given_up(queue, monkeypatch):
    monkeypatch.setattr(compute, "RUN_LIMIT", 0.02)

    async def hangs():
        await asyncio.Event().wait()

    with pytest.raises(TimeoutError):
        await queue.run("model", "now", "hangs", hangs)
    assert names(queue, "running") == []


async def test_a_full_lane_refuses_more(queue, monkeypatch):
    monkeypatch.setattr(compute, "MAX_WAITING", 1)
    work = Work(queue)
    work.add("running", "now")
    work.add("waiting", "now")
    await settle()
    with pytest.raises(QueueFull):
        await work.add("refused", "now")
    await work.release("running")
    await work.drain()


async def test_close_ends_everything(queue):
    work = Work(queue)
    calls = [work.add("running", "now"), work.add("waiting", "now")]
    await settle()
    await queue.close()
    done = await asyncio.gather(*calls, return_exceptions=True)
    assert all(isinstance(item, asyncio.CancelledError) for item in done)
    assert work.started == ["running"] and names(queue, "running") == []
    with pytest.raises(QueueFull):
        await work.add("late", "now")


async def test_a_time_limit_stands_still_while_waiting(queue):
    work = Work(queue)
    work.add("running", "now")
    await settle()

    async def quick():
        return "done"

    async def limited(call):
        async with WorkTimer(0.05) as timer:
            return await queue.run("model", "later", "limited", call, timer)

    waiting = asyncio.create_task(limited(quick))
    await asyncio.sleep(0.15)
    assert not waiting.done()
    await work.release("running")
    assert await waiting == "done"

    async def slow():
        await asyncio.sleep(0.3)

    with pytest.raises(TimeoutError):
        await limited(slow)
    await queue.close()


# ── spend budgets ─────────────────────────────────────────────────────────────


class Model:
    """Stands in for ``hermes.oneshot`` and waits to be released."""

    def __init__(self, core, monkeypatch) -> None:
        self.calls: list[str] = []
        self.gate = asyncio.Event()
        self.core = core
        self.seen: list[list] = []
        monkeypatch.setattr(core.hermes, "oneshot", self.oneshot)

    async def oneshot(self, instructions, text, max_tokens=800):
        self.calls.append(instructions)
        self.seen.append(self.core.queue.snapshot()[0]["running"])
        await self.gate.wait()
        return "ok"


def ask(core, name: str = "TASK: x", bucket: str = "day", priority: str = "now"):
    return asyncio.create_task(
        core.llm.ask(name, "x" * 400, priority=priority, kind="test", bucket=bucket)
    )


@pytest.mark.parametrize("slots", [1, 2])
async def test_queued_calls_cannot_overspend_together(core, monkeypatch, slots):
    core.queue.lanes["model"].slots = slots
    model = Model(core, monkeypatch)
    # Room for one call at its most expensive, not for two.
    ceiling = core.llm.estimate("TASK: x", "x" * 400, output_tokens=800)
    core.llm.budgets["day"] = ceiling * 1.0001
    first, second = ask(core), ask(core)
    await settle()
    assert len(model.calls) == 1
    model.gate.set()
    done = await asyncio.gather(first, second, return_exceptions=True)
    # With one slot the second is checked after the first has paid its real, smaller cost; with
    # two, while the first still holds its full cost. Neither leaves room.
    assert isinstance(done[1], BudgetExceeded)
    assert done[0] == "ok" and core.llm.spent("day") <= core.llm.budgets["day"]
    assert core.llm._held["day"] == pytest.approx(0)


async def test_the_budget_is_checked_when_the_call_starts(core, monkeypatch):
    model = Model(core, monkeypatch)
    first = ask(core)
    second = ask(core)
    await settle()
    core.llm.budgets["day"] = 0.0
    model.gate.set()
    assert await first == "ok"
    with pytest.raises(BudgetExceeded):
        await second
    assert len(model.calls) == 1


async def test_a_call_whose_caller_left_is_still_charged(core, monkeypatch):
    model = Model(core, monkeypatch)
    gone = ask(core)
    await settle()
    gone.cancel()
    await settle()
    model.gate.set()
    await until(lambda: core.llm.spent("day") > 0)


async def test_a_call_stopped_by_shutdown_is_charged_for_its_input(core, monkeypatch):
    Model(core, monkeypatch)
    call = ask(core)
    await settle()
    await core.queue.close()
    with pytest.raises(asyncio.CancelledError):
        await call
    assert core.llm.spent("day") == pytest.approx(core.llm.estimate("TASK: x", "x" * 400))


async def test_a_call_cancelled_while_waiting_costs_nothing(core, monkeypatch):
    model = Model(core, monkeypatch)
    first = ask(core, "first", "day")
    waiting = ask(core, "second", "night", "later")
    await settle()
    waiting.cancel()
    await settle()
    model.gate.set()
    await first
    assert model.calls == ["first"] and core.llm.spent("night") == 0


# ── who runs as what ──────────────────────────────────────────────────────────


async def test_the_owner_waiting_is_now_and_night_work_is_later(core, clock, monkeypatch):
    model = Model(core, monkeypatch)
    model.gate.set()
    clock.set(at("2026-11-10 23:30"))
    await core.asker.ask("What does the debrief show?")
    with pytest.raises(Exception, match="JSON"):
        await core.dumps.start("I need to email Sam")
    core.sleep.engine.state = "sleeping"
    core.night.queue_research("topic", ["https://example.org/a"])
    await core.night.run()
    core.night.queue_research("another", ["https://example.org/a"])
    # A finished job is not repeated on the same night, so move to the next one.
    clock.set(at("2026-11-11 23:30"))
    await core.night.run(forced=True)
    found = [(item["kind"], item["priority"]) for running in model.seen for item in running]
    assert found == [
        ("ask", "now"),
        ("brain dump", "now"),
        ("night job: research", "later"),
        ("night job: research", "now"),
    ]


# ── night jobs ────────────────────────────────────────────────────────────────


@pytest.fixture
def research_only(core, clock, monkeypatch):
    """One short night job that needs one model call, with the model already busy."""
    clock.set(at("2026-11-10 23:30"))
    monkeypatch.setattr(jobs, "JOBS", (jobs.Job("research", 0.2, 0.40, False),))
    core.night.queue_research("topic", ["https://example.org/a"])
    core.sleep.engine.state = "sleeping"
    return Work(core.queue)


def status(core) -> str:
    return core.night.runs().runs[0].status


async def test_waiting_in_the_queue_does_not_time_a_night_job_out(core, research_only):
    research_only.add("busy", "now")
    run = asyncio.create_task(core.night.run())
    await until(lambda: names(core.queue, "waiting") == ["night job: research"])
    await asyncio.sleep(0.4)
    assert not run.done()
    await research_only.release("busy")
    await run
    assert status(core) == "ok" and core.night.runs().research[0].status == "done"


async def test_a_slow_night_call_still_times_out(core, research_only, monkeypatch):
    model = Model(core, monkeypatch)
    await core.night.run()
    assert status(core) == "timeout"
    model.gate.set()
    await until(lambda: not core.queue.lanes["model"].running)


@pytest.mark.parametrize("woken_to", ["awake", "waking", "cant_sleep"])
async def test_a_waiting_night_job_stops_when_sleep_ends(core, research_only, woken_to):
    research_only.add("busy", "now")
    run = asyncio.create_task(core.night.run())
    await until(lambda: names(core.queue, "waiting") == ["night job: research"])
    core.sleep.engine.state = woken_to
    core.night.state_changed()
    await asyncio.wait_for(run, 1)
    assert status(core) == "stopped" and names(core.queue, "waiting") == []
    assert core.night.runs().research[0].status == "queued"
    await research_only.drain()


async def test_a_manual_wake_stops_the_night_run(core, research_only):
    research_only.add("busy", "now")
    run = asyncio.create_task(core.night.run())
    await until(lambda: names(core.queue, "waiting") != [])
    core.sleep.engine.state = "sleeping"
    core.sleep.toggle("awake")
    await asyncio.wait_for(run, 1)
    assert status(core) == "stopped"
    await research_only.drain()


async def test_waking_leaves_the_running_call_and_runs_the_job_again(
    core, research_only, monkeypatch
):
    model = Model(core, monkeypatch)
    run = asyncio.create_task(core.night.run())
    await until(lambda: model.calls)
    core.sleep.engine.state = "awake"
    core.night.state_changed()
    await asyncio.wait_for(run, 1)
    assert status(core) == "stopped"
    # The call is not killed: it finishes, is paid for, and its answer is dropped.
    assert names(core.queue, "running") == ["night job: research"]
    model.gate.set()
    await until(lambda: not core.queue.lanes["model"].running)
    assert core.llm.spent("night") > 0
    core.sleep.engine.state = "sleeping"
    await core.night.run()
    assert status(core) == "ok"


async def test_a_forced_run_is_not_stopped_by_waking(core, research_only):
    research_only.add("busy", "now")
    core.sleep.engine.state = "awake"
    run = asyncio.create_task(core.night.run(forced=True))
    await until(lambda: names(core.queue, "waiting") != [])
    core.night.state_changed()
    await research_only.release("busy")
    await run
    assert status(core) == "ok"


async def test_cancelling_the_whole_run_is_not_recorded_as_stopped(core, research_only):
    research_only.add("busy", "now")
    run = asyncio.create_task(core.night.run())
    await until(lambda: names(core.queue, "waiting") != [])
    run.cancel()
    with pytest.raises(asyncio.CancelledError):
        await run
    assert status(core) == "running" and names(core.queue, "waiting") == []
    await research_only.drain()


# ── speech, the route and the live updates ────────────────────────────────────


async def test_speech_does_not_wait_behind_the_model(core):
    work = Work(core.queue)
    work.add("busy", "now")
    await settle()
    assert await core.transcribe(b"x", "audio/wav", "now")
    assert (await core.speaking.say("hello", "now")).content_type == "audio/wav"
    await work.drain()


@pytest.mark.parametrize(
    ("stt", "tts", "lanes"),
    [
        ("http://nas:8000", "http://NAS:8000/tts", {"model", "speech"}),
        (
            "http://nas:8000",
            "http://nas:8880",
            {"model", "speech to text", "text to speech"},
        ),
        ("", "", {"model", "speech to text", "text to speech"}),
    ],
)
async def test_one_speech_server_is_one_lane(tmp_path, clock, stt, tts, lanes):
    settings = Settings(
        _env_file=None,
        SUNNY_OS_DATA_DIR=tmp_path,
        SUNNY_OS_VAULT_DIR=tmp_path / "vault",
        SUNNY_OS_STT_URL=stt,
        SUNNY_OS_TTS_URL=tts,
    )
    core = Core(settings, clock=clock, db=Database(":memory:"), hermes=UnconfiguredHermes())
    assert set(core.queue.lanes) == lanes


async def test_interactive_speech_goes_before_background_speech(core, monkeypatch):
    said: list[str] = []
    gate = asyncio.Event()

    async def synthesize(text, voice, speed):
        said.append(text)
        await gate.wait()
        return Speech(b"x", "audio/wav")

    monkeypatch.setattr(core.tts, "synthesize", synthesize)
    calls = []
    for text, priority in (("first", "later"), ("background", "later"), ("reply", "now")):
        calls.append(asyncio.create_task(core.speaking.say(text, priority)))
        await settle()
    gate.set()
    await asyncio.gather(*calls)
    assert said == ["first.", "reply.", "background."]


async def test_changes_are_announced_once_and_never_to_the_kiosk(core, monkeypatch):
    sent = []
    monkeypatch.setattr(
        core.bus, "publish", lambda kind, data, **options: sent.append((kind, data, options))
    )
    work = Work(core.queue)
    work.add("one", "now")
    work.add("two", "now")
    await until(lambda: sent)
    assert sent == [("queue", {}, {"kiosk": False})]
    await work.drain()


def test_the_queue_route(core, client, tokens):
    found = client.get("/api/queue", headers=tokens("web")).json()
    assert [lane["name"] for lane in found["lanes"]] == [
        "model",
        "speech to text",
        "text to speech",
    ]
    assert found["lanes"][0] == {"name": "model", "slots": 1, "running": [], "waiting": []}
    assert client.get("/api/queue", headers=tokens("kiosk")).status_code == 403
    assert client.get("/api/queue").status_code == 401


async def test_the_queue_never_holds_the_text_of_a_call(core, monkeypatch):
    model = Model(core, monkeypatch)
    calls = [ask(core, "SECRET INSTRUCTIONS"), ask(core, "MORE SECRETS")]
    await settle()
    shown = core.queue_data().model_dump_json()
    assert "SECRET" not in shown and "xxxx" not in shown
    model.gate.set()
    await asyncio.gather(*calls)
