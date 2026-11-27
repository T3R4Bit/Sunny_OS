"""Table-driven sleep/wake scenarios on a fake clock.

Each step is ``(time, action)``. Between steps the clock moves a minute at a time and the engine
ticks, as the scheduler would. Actions: signal, expect (state), pending (kind or None), manual,
cancel, accept, and every (a repeating signal: kind, value, until, minutes).
"""

from datetime import timedelta

import pytest
from parhelion_core.clock import FakeClock, default_debrief_mode, logging_day
from parhelion_core.sleep.engine import SleepEngine
from parhelion_core.sleep.prior import TimePrior
from parhelion_core.sleep.service import chat_phrase, parse_phrase

from .conftest import at


def sig(kind, value, device="pc"):
    return ("signal", kind, value, device)


def state(name):
    return ("expect", name)


def pending(kind):
    return ("pending", kind)


SCENARIOS = {
    "normal night": (
        "2026-11-10 21:00",
        [
            ("2026-11-10 21:00", sig("desktop", "active")),
            ("2026-11-10 22:30", sig("activity", "chat")),
            ("2026-11-10 22:50", sig("desktop", "lock")),
            ("2026-11-10 23:00", sig("sleep_focus", "on", "phone")),
            ("2026-11-10 23:01", pending("auto_sleep")),
            ("2026-11-10 23:09", state("awake")),
            ("2026-11-10 23:11", state("sleeping")),
            ("2026-11-11 07:00", sig("alarm", "stopped", "phone")),
            ("2026-11-11 07:00", state("waking")),
            ("2026-11-11 07:59", state("waking")),
            ("2026-11-11 08:01", state("awake")),
        ],
        ["sleeping", "waking", "awake"],
    ),
    "late night with the PC left open": (
        "2026-11-10 23:00",
        [
            ("2026-11-10 23:00", ("every", "desktop", "active", "2026-11-11 02:00", 1)),
            ("2026-11-11 01:00", pending(None)),
            ("2026-11-11 02:00", state("awake")),
            ("2026-11-11 02:10", sig("desktop", "idle")),
            ("2026-11-11 02:25", pending(None)),
            ("2026-11-11 02:31", pending("auto_sleep")),
            ("2026-11-11 02:42", state("sleeping")),
        ],
        ["sleeping"],
    ),
    "can't sleep at 2 a.m.": (
        "2026-11-10 23:00",
        [
            ("2026-11-10 23:00", ("manual", "sleeping")),
            ("2026-11-11 02:00", ("every", "activity", "app", "2026-11-11 02:08", 1)),
            ("2026-11-11 02:04", pending(None)),
            ("2026-11-11 02:08", pending("propose_cant_sleep")),
            ("2026-11-11 02:08", state("sleeping")),
            ("2026-11-11 02:09", ("accept",)),
            ("2026-11-11 02:09", state("cant_sleep")),
            ("2026-11-11 02:30", state("cant_sleep")),
            ("2026-11-11 03:20", ("manual", "sleeping")),
            ("2026-11-11 07:10", sig("alarm", "stopped", "phone")),
            ("2026-11-11 07:10", state("waking")),
        ],
        ["sleeping", "cant_sleep", "sleeping", "waking"],
    ),
    "a short wake in the night proposes nothing": (
        "2026-11-10 23:00",
        [
            ("2026-11-10 23:00", ("manual", "sleeping")),
            ("2026-11-11 02:00", ("every", "activity", "app", "2026-11-11 02:03", 1)),
            ("2026-11-11 02:30", pending(None)),
            ("2026-11-11 02:30", state("sleeping")),
        ],
        ["sleeping"],
    ),
    "Sleep Focus never turned on": (
        "2026-11-10 22:00",
        [
            ("2026-11-10 23:00", sig("desktop", "active")),
            ("2026-11-10 23:30", sig("activity", "app")),
            ("2026-11-10 23:30", sig("desktop", "lock")),
            ("2026-11-10 23:59", pending(None)),
            ("2026-11-11 00:01", pending("auto_sleep")),
            ("2026-11-11 00:12", state("sleeping")),
            ("2026-11-11 07:30", sig("alarm", "stopped", "phone")),
            ("2026-11-11 07:30", state("waking")),
        ],
        ["sleeping", "waking"],
    ),
    "alarm snoozed twice": (
        "2026-11-10 22:30",
        [
            ("2026-11-10 22:40", sig("desktop", "lock")),
            ("2026-11-10 23:00", sig("sleep_focus", "on", "phone")),
            ("2026-11-10 23:15", state("sleeping")),
            ("2026-11-11 07:00", sig("alarm", "snoozed", "phone")),
            ("2026-11-11 07:00", sig("sleep_focus", "off", "phone")),
            ("2026-11-11 07:01", state("sleeping")),
            ("2026-11-11 07:09", sig("alarm", "snoozed", "phone")),
            ("2026-11-11 07:10", state("sleeping")),
            ("2026-11-11 07:18", sig("alarm", "stopped", "phone")),
            ("2026-11-11 07:18", state("waking")),
        ],
        ["sleeping", "waking"],
    ),
    "a 15:00 nap does not trigger sleeping": (
        "2026-11-10 14:00",
        [
            ("2026-11-10 14:30", sig("activity", "app")),
            ("2026-11-10 14:50", sig("desktop", "lock")),
            ("2026-11-10 15:00", sig("sleep_focus", "on", "phone")),
            ("2026-11-10 15:15", pending(None)),
            ("2026-11-10 16:30", pending(None)),
            ("2026-11-10 16:30", state("awake")),
        ],
        [],
    ),
    "focus off before 04:00 does not wake": (
        "2026-11-10 23:00",
        [
            ("2026-11-10 23:00", ("manual", "sleeping")),
            ("2026-11-11 02:00", sig("sleep_focus", "off", "phone")),
            ("2026-11-11 02:01", state("sleeping")),
            ("2026-11-11 05:30", sig("sleep_focus", "off", "phone")),
            ("2026-11-11 05:30", state("waking")),
        ],
        ["sleeping", "waking"],
    ),
    "cancel holds off the next proposal": (
        "2026-11-10 22:30",
        [
            ("2026-11-10 23:00", sig("sleep_focus", "on", "phone")),
            ("2026-11-10 23:01", ("cancel",)),
            ("2026-11-10 23:30", pending(None)),
            ("2026-11-10 23:30", state("awake")),
            ("2026-11-10 23:47", pending("auto_sleep")),
        ],
        [],
    ),
    "activity during the confirm window withdraws it": (
        "2026-11-10 22:30",
        [
            ("2026-11-10 23:00", sig("sleep_focus", "on", "phone")),
            ("2026-11-10 23:01", pending("auto_sleep")),
            ("2026-11-10 23:05", sig("activity", "chat")),
            ("2026-11-10 23:05", pending(None)),
            ("2026-11-10 23:09", state("awake")),
        ],
        [],
    ),
    "manual awake beats every signal": (
        "2026-11-10 22:30",
        [
            ("2026-11-10 22:40", sig("desktop", "lock")),
            ("2026-11-10 23:00", sig("sleep_focus", "on", "phone")),
            ("2026-11-10 23:20", state("sleeping")),
            ("2026-11-10 23:25", ("manual", "awake")),
            ("2026-11-10 23:25", state("awake")),
            ("2026-11-11 00:20", state("awake")),
        ],
        ["sleeping", "awake"],
    ),
    "nothing detected overnight": (
        "2026-11-10 12:00",
        [("2026-11-11 08:00", state("awake")), ("2026-11-11 08:00", pending(None))],
        None,
    ),
}


@pytest.mark.parametrize("name", list(SCENARIOS))
def test_scenario(name):
    start, steps, transitions = SCENARIOS[name]
    clock = FakeClock(at(start))
    engine = SleepEngine(clock, TimePrior)
    seen: list[str] = []
    repeats: list[list] = []

    def run(changes):
        seen.extend(c.to_state for c in changes)

    def advance(target):
        while clock.now() < target:
            clock.advance(minutes=1)
            for repeat in repeats:
                kind, value, until, every, due = repeat
                if due <= clock.now() <= until:
                    run(engine.ingest(kind, value, "pc"))
                    repeat[4] = due + every
            run(engine.tick())

    for when, action in steps:
        advance(at(when))
        verb = action[0]
        if verb == "signal":
            run(engine.ingest(action[1], action[2], action[3]))
        elif verb == "every":
            _, kind, value, until, minutes = action
            run(engine.ingest(kind, value, "pc"))
            every = timedelta(minutes=minutes)
            repeats.append([kind, value, at(until), every, clock.now() + every])
        elif verb == "manual":
            run(engine.manual(action[1]))
        elif verb == "cancel":
            assert engine.cancel_pending()
        elif verb == "accept":
            run(engine.accept_pending())
        elif verb == "expect":
            assert engine.state == action[1], f"{name} at {when}: {engine.state} {engine.score()}"
        elif verb == "pending":
            actual = engine.pending.kind if engine.pending else None
            assert actual == action[1], f"{name} at {when}: {actual} {engine.score()}"

    # "nothing detected overnight" never sleeps; its score stays below the threshold.
    assert seen == (transitions or [])


def test_snapshot_round_trip():
    clock = FakeClock(at("2026-11-10 23:00"))
    engine = SleepEngine(clock, TimePrior)
    engine.ingest("sleep_focus", "on", "phone")
    other = SleepEngine(clock, TimePrior)
    other.restore(engine.snapshot())
    assert other.pending and other.pending.deadline == engine.pending.deadline
    assert other.score() == engine.score()


def test_prior_learns_from_history():
    nights = [(at(f"2026-11-0{d} 01:00"), at(f"2026-11-0{d} 09:30")) for d in range(1, 8)]
    prior = TimePrior.learn(nights)
    assert prior.bedtime.strftime("%H:%M") == "01:00"
    assert prior.wake.strftime("%H:%M") == "09:30"
    assert not prior.in_window(at("2026-11-10 22:00"))
    assert prior.in_window(at("2026-11-10 00:30"))


def test_logging_day_and_default_mode():
    assert logging_day(at("2026-11-11 04:59")).isoformat() == "2026-11-10"
    assert logging_day(at("2026-11-11 05:00")).isoformat() == "2026-11-11"
    assert default_debrief_mode(at("2026-11-11 18:29")) == "morning"
    assert default_debrief_mode(at("2026-11-11 18:30")) == "night"
    assert default_debrief_mode(at("2026-11-11 02:00")) == "night"


@pytest.mark.parametrize(
    "text,expected",
    [
        ("going to bed", ("sleeping", None)),
        ("Good night Sunny", ("sleeping", "night")),
        ("I can’t sleep", ("cant_sleep", None)),
        ("I'm awake", ("awake", None)),
        ("good morning", ("awake", "morning")),
        ("what is on tomorrow", (None, None)),
    ],
)
def test_phrases(text, expected):
    assert parse_phrase(text) == expected


def test_service_audits_sessions_corrections_and_queued_alerts(core, clock):
    clock.set(at("2026-11-10 23:00"))
    watcher = core.bus.subscribe(frozenset({"read"}))
    core.sleep.toggle("sleeping")
    while not watcher.queue.empty():
        watcher.queue.get_nowait()
    core.sleep.alert("Agent error in homelab")
    assert watcher.queue.empty(), "nothing is pushed while sleeping"
    assert core.sleep.state().queued_alerts == 1
    clock.set(at("2026-11-11 07:00"))
    core.sleep.signal("alarm", "stopped", "phone")
    kinds = [watcher.queue.get_nowait()["type"] for _ in range(watcher.queue.qsize())]
    assert "alert" in kinds and core.sleep.state().queued_alerts == 0

    log = core.sleep.log()
    assert [t.to_state for t in log.transitions] == ["waking", "sleeping"]
    assert any("manual" in s for s in log.transitions[1].signals)
    session = core.sleep.session(logging_day(at("2026-11-10 23:00")))
    assert session["end_ts"].startswith("2026-11-11T07:00")
    assert core.sleep.correct(log.transitions[1].id, "sleeping", "2026-11-11T00:15", "late")
    session = core.sleep.session(logging_day(at("2026-11-10 23:00")))
    assert session["start_ts"].startswith("2026-11-11T00:15")


def test_garmin_corrects_records_but_never_state(core, clock):
    clock.set(at("2026-11-10 23:00"))
    core.sleep.toggle("sleeping")
    night = logging_day(clock.now())
    core.sleep.retro_correct(night, at("2026-11-10 23:40"), at("2026-11-11 06:50"))
    assert core.sleep.engine.state == "sleeping"
    assert core.sleep.session(night)["garmin_start"].startswith("2026-11-10T23:40")


@pytest.mark.parametrize(
    "text,expected",
    [
        ("good night", "sleeping"),
        ("I'm up", "awake"),
        ("I'm up for lunch", None),
        ("why do I say I can't sleep?", None),
        ("write a story about a child going to bed early", None),
    ],
)
def test_only_short_chat_messages_toggle_sleep(text, expected):
    assert chat_phrase(text) == expected


def test_saying_good_night_in_chat_starts_sleep(client, tokens, core):
    body = {"profile": "default", "text": "good night"}
    response = client.post("/api/chats/c-1/messages", json=body, headers=tokens("web"))
    assert response.status_code == 200
    assert core.sleep.engine.state == "sleeping"
