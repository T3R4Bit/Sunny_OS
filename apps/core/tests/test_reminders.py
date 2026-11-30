"""Scheduling: persisted, fired once, held or not held while sleeping."""

import sqlite3
from datetime import timedelta

import pytest
from sunny_os_core.clock import FakeClock
from sunny_os_core.container import Core
from sunny_os_core.db import Database
from sunny_os_core.hermes.fixture import FixtureHermes
from sunny_os_core.reminders.service import ReminderError

from .conftest import at


@pytest.fixture
def quiet(core) -> Core:
    """Sleep changes without the night jobs they would start."""
    core.sleep._listeners.clear()
    return core


def due(core: Core, **ahead: float):
    return core.clock.now() + timedelta(**ahead)


def sent(core: Core, channel: str = "homeassistant") -> list[str]:
    return [m.title for m in core.notifier.channels[channel].sent]


async def run(core: Core) -> None:
    core.reminders.tick()
    await core.notifier.deliver_due()


async def test_fires_once_at_its_time(quiet, clock):
    made = quiet.reminders.create("reminder", "Water the plants", due(quiet, minutes=20))
    clock.advance(minutes=19, seconds=59)
    await run(quiet)
    assert sent(quiet) == []
    clock.advance(seconds=1)
    await run(quiet)
    await run(quiet)
    clock.advance(hours=5)
    await run(quiet)
    assert sent(quiet) == ["Reminder: Water the plants"]
    assert quiet.reminders.get(made.id).status == "fired"


async def test_two_due_together_both_fire(quiet, clock):
    quiet.reminders.create("reminder", "One", due(quiet, minutes=1))
    quiet.reminders.create("alarm", "Two", due(quiet, minutes=1))
    clock.advance(minutes=1)
    await run(quiet)
    assert sorted(sent(quiet)) == ["Alarm: Two", "Reminder: One"]


def reopen(settings, clock, path) -> Core:
    return Core(
        settings,
        clock=clock,
        db=Database(path),
        hermes=FixtureHermes(clock, speed=50, replay=False),
    )


async def test_survives_a_restart_and_never_fires_twice(settings, tmp_path):
    clock = FakeClock(at("2026-11-10 12:00"))
    path = tmp_path / "restart.sqlite3"
    first = reopen(settings, clock, path)
    made = first.reminders.create("alarm", "Wake", due(first, hours=1), "in 1 hour")
    first.db.close()

    # Core was stopped when it came due: it fires at the next start and says it is late.
    clock.advance(hours=3)
    second = reopen(settings, clock, path)
    assert second.reminders.get(made.id).phrase == "in 1 hour"
    await run(second)
    assert sent(second) == ["Alarm: Wake"]
    assert (
        second.notifier.channels["homeassistant"]
        .sent[0]
        .body.startswith("Late: due Tue Nov 10, 1:00 PM")
    )
    second.db.close()

    third = reopen(settings, clock, path)
    await run(third)
    assert sent(third) == []
    assert len(third.notifier.history()) == 1
    third.db.close()


async def test_firing_and_its_notification_are_one_write(quiet, clock, monkeypatch):
    made = quiet.reminders.create("reminder", "Atomic", due(quiet, minutes=1))
    clock.advance(minutes=1)

    def broken(*args, **kwargs):
        raise RuntimeError("disk full")

    with monkeypatch.context() as patch:
        patch.setattr(quiet.sleep, "alert", broken)
        with pytest.raises(RuntimeError):
            quiet.reminders.tick()
    assert quiet.reminders.get(made.id).status == "scheduled"
    assert quiet.notifier.history() == []
    await run(quiet)
    assert sent(quiet) == ["Reminder: Atomic"]


async def test_a_reminder_waits_while_sleeping_and_an_alarm_does_not(quiet, clock):
    subscriber = quiet.bus.subscribe(frozenset({"read"}))
    quiet.reminders.create("reminder", "Bins", due(quiet, minutes=5))
    quiet.reminders.create("alarm", "Flight", due(quiet, minutes=5))
    quiet.sleep.toggle("sleeping")
    clock.advance(minutes=5)
    await run(quiet)

    assert sent(quiet) == ["Alarm: Flight"]
    shown = [m["data"] for m in _drain(subscriber) if m["type"] == "alert"]
    assert [(a["level"], a["text"].split(": ")[1]) for a in shown] == [("alarm", "Flight")]
    states = {d.title: d.status for d in quiet.notifier.history()}
    assert states == {"Reminder: Bins": "queued", "Alarm: Flight": "sent"}
    assert quiet.sleep.state().queued_alerts == 1

    clock.advance(hours=7)
    quiet.sleep.toggle("awake")
    await quiet.notifier.deliver_due()
    assert sent(quiet) == ["Alarm: Flight", "Reminder: Bins"]
    texts = [m["data"]["text"] for m in _drain(subscriber) if m["type"] == "alert"]
    assert any("Bins" in t for t in texts)


def _drain(subscriber) -> list[dict]:
    out = []
    while not subscriber.queue.empty():
        out.append(subscriber.queue.get_nowait())
    return out


async def test_a_kiosk_hears_nothing_about_reminders(quiet, clock):
    kiosk = quiet.bus.subscribe(frozenset({"read", "kiosk"}))
    web = quiet.bus.subscribe(frozenset({"read", "chat"}))
    quiet.reminders.create("alarm", "Private alarm", due(quiet, minutes=1))
    quiet.reminders.create("reminder", "Private note", due(quiet, minutes=1))
    quiet.reminders.create("reminder", "Held note", due(quiet, minutes=3))
    clock.advance(minutes=1)
    quiet.reminders.tick()
    quiet.sleep.toggle("sleeping")
    clock.advance(minutes=2)
    quiet.reminders.tick()
    quiet.sleep.toggle("awake")

    def about(messages):
        return [
            m
            for m in messages
            if m["type"] == "reminders" or (m["type"] == "alert" and "note" in str(m["data"]))
        ]

    seen = _drain(kiosk)
    assert about(seen) == [] and "Private" not in str(seen)
    assert about(_drain(web))


async def test_snooze_brings_it_back_once(quiet, clock):
    made = quiet.reminders.create("alarm", "Up", due(quiet, minutes=1))
    clock.advance(minutes=1)
    await run(quiet)
    again = quiet.reminders.snooze(made.id, 9)
    assert again.status == "scheduled"
    assert again.due_at == "2026-11-10T12:10:00-06:00"
    clock.advance(minutes=8)
    await run(quiet)
    assert len(sent(quiet)) == 1
    clock.advance(minutes=1)
    await run(quiet)
    await run(quiet)
    assert sent(quiet) == ["Alarm: Up", "Alarm: Up"]


def test_snoozing_a_waiting_one_moves_it_later(quiet):
    made = quiet.reminders.create("reminder", "Later", due(quiet, hours=2))
    assert quiet.reminders.snooze(made.id, 30).due_at == "2026-11-10T14:30:00-06:00"


async def test_done_or_deleted_withdraws_what_is_still_queued(quiet, clock):
    done = quiet.reminders.create("reminder", "Done early", due(quiet, minutes=1))
    gone = quiet.reminders.create("reminder", "Deleted", due(quiet, minutes=1))
    quiet.sleep.toggle("sleeping")
    clock.advance(minutes=1)
    await run(quiet)
    quiet.reminders.complete(done.id)
    quiet.reminders.delete(gone.id)
    quiet.sleep.toggle("awake")
    await quiet.notifier.deliver_due()
    assert sent(quiet) == []
    assert {d.status for d in quiet.notifier.history()} == {"cancelled"}
    with pytest.raises(KeyError):
        quiet.reminders.get(gone.id)
    with pytest.raises(ReminderError):
        quiet.reminders.snooze(done.id, 5)


async def test_renaming_replaces_the_queued_message(quiet, clock):
    made = quiet.reminders.create("reminder", "Old name", due(quiet, minutes=1))
    quiet.sleep.toggle("sleeping")
    clock.advance(minutes=1)
    await run(quiet)
    quiet.reminders.update(made.id, title="New name")
    quiet.sleep.toggle("awake")
    await quiet.notifier.deliver_due()
    assert sent(quiet) == ["Reminder: New name"]


async def test_making_a_queued_reminder_an_alarm_sends_it_now(quiet, clock):
    made = quiet.reminders.create("reminder", "Urgent", due(quiet, minutes=1))
    quiet.sleep.toggle("sleeping")
    clock.advance(minutes=1)
    await run(quiet)
    quiet.reminders.update(made.id, kind="alarm")
    await quiet.notifier.deliver_due()
    assert sent(quiet) == ["Alarm: Urgent"]


async def test_editing_the_time_schedules_it_again(quiet, clock):
    made = quiet.reminders.create("reminder", "Again", due(quiet, minutes=1))
    clock.advance(minutes=1)
    await run(quiet)
    quiet.reminders.complete(made.id)
    edited = quiet.reminders.update(made.id, due=due(quiet, minutes=10), phrase="in 10 minutes")
    assert (edited.status, edited.done_at) == ("scheduled", None)
    clock.advance(minutes=10)
    await run(quiet)
    assert len(sent(quiet)) == 2


def test_refuses_the_past_and_a_time_without_an_offset(quiet):
    with pytest.raises(ReminderError):
        quiet.reminders.create("reminder", "Past", due(quiet, minutes=-1))
    with pytest.raises(ReminderError):
        quiet.reminders.create("reminder", "Naive", due(quiet, minutes=5).replace(tzinfo=None))
    with pytest.raises(ReminderError):
        quiet.reminders.create("reminder", "   ", due(quiet, minutes=5))
    assert quiet.reminders.lists().upcoming == []


@pytest.mark.parametrize(
    ("start", "target"),
    [
        ("2027-03-13 22:00", "2027-03-14T07:00:00-05:00"),
        ("2027-11-06 22:00", "2027-11-07T07:00:00-06:00"),
        # The repeated hour fires on its first pass and not again an hour later.
        ("2027-11-06 22:00", "2027-11-07T01:30:00-05:00"),
    ],
)
async def test_fires_once_across_a_clock_change(quiet, clock, start, target):
    from datetime import datetime

    clock.set(at(start))
    when = datetime.fromisoformat(target)
    quiet.reminders.create("alarm", "DST", when)
    fired = []
    for _ in range(14 * 60):
        clock.advance(minutes=1)
        fired += [clock.now().isoformat(timespec="seconds")] * len(quiet.reminders.tick())
    assert fired == [target]


def _alerts(subscriber) -> list[str]:
    return [m["data"]["text"] for m in _drain(subscriber) if m["type"] == "alert"]


@pytest.mark.parametrize("action", ["complete", "delete", "reschedule", "snooze"])
async def test_a_held_in_app_alert_goes_with_its_reminder(quiet, clock, action):
    made = quiet.reminders.create("reminder", "Stale", due(quiet, minutes=1))
    quiet.reminders.create("reminder", "Kept", due(quiet, minutes=1))
    quiet.sleep.toggle("sleeping")
    clock.advance(minutes=1)
    await run(quiet)
    subscriber = quiet.bus.subscribe(frozenset({"read"}))
    if action == "complete":
        quiet.reminders.complete(made.id)
    elif action == "delete":
        quiet.reminders.delete(made.id)
    elif action == "reschedule":
        quiet.reminders.update(made.id, due=due(quiet, hours=9))
    else:
        quiet.reminders.snooze(made.id, 540)
    assert quiet.sleep.state().queued_alerts == 1
    quiet.sleep.toggle("awake")
    (text,) = _alerts(subscriber)
    assert "Kept" in text


async def test_renaming_replaces_the_held_in_app_alert(quiet, clock):
    made = quiet.reminders.create("reminder", "Old name", due(quiet, minutes=1))
    quiet.sleep.toggle("sleeping")
    clock.advance(minutes=1)
    await run(quiet)
    subscriber = quiet.bus.subscribe(frozenset({"read"}))
    quiet.reminders.update(made.id, title="New name")
    quiet.sleep.toggle("awake")
    (text,) = _alerts(subscriber)
    assert "New name" in text


async def test_making_a_held_reminder_an_alarm_shows_it_now_and_once(quiet, clock):
    made = quiet.reminders.create("reminder", "Urgent", due(quiet, minutes=1))
    quiet.sleep.toggle("sleeping")
    clock.advance(minutes=1)
    await run(quiet)
    subscriber = quiet.bus.subscribe(frozenset({"read"}))
    quiet.reminders.update(made.id, kind="alarm")
    (text,) = _alerts(subscriber)
    assert text.startswith("Alarm ")
    quiet.sleep.toggle("awake")
    assert _alerts(subscriber) == []


def test_an_older_alerts_table_gains_its_source(tmp_path):
    path = tmp_path / "old.sqlite3"
    old = sqlite3.connect(path)
    old.execute(
        "CREATE TABLE alerts (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT NOT NULL, "
        "level TEXT NOT NULL, text TEXT NOT NULL, delivered_at TEXT)"
    )
    old.execute("INSERT INTO alerts (ts, level, text) VALUES ('t', 'alert', 'held')")
    old.commit()
    old.close()
    for _ in range(2):
        db = Database(path)
        assert db.all("SELECT text, source FROM alerts") == [{"text": "held", "source": ""}]
        db.close()
