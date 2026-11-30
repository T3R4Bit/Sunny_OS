"""The Garmin daily check: did last night arrive?"""

import pytest
from sunny_os_core.health.adapter import UnconfiguredHealth

from .conftest import at
from .test_health import assert_factual

NIGHT = "2026-11-09"
FULL = {
    "sleep_minutes": 422,
    "sleep_quality": 80,
    "resting_hr": 54,
    "body_battery": 70,
    "stress": 30,
}


def check(core):
    found = core.health.daily_check()
    assert_factual(found.statement)
    return found


def test_complete(core):
    core.health._merge(NIGHT, FULL)
    found = check(core)
    assert (found.state, found.night, found.missing) == ("complete", NIGHT, [])
    assert "7h02" in found.statement


def test_partial_names_what_is_absent(core):
    core.health._merge(NIGHT, {**FULL, "stress": None, "sleep_minutes": None})
    found = check(core)
    assert found.state == "partial" and found.missing == ["sleep duration", "stress"]


@pytest.mark.parametrize(
    ("now", "synced", "state"),
    [
        ("2026-11-10 07:00", None, "waiting"),
        ("2026-11-10 12:00", None, "waiting"),
        # The last sync was the evening before, so it could not hold this night.
        ("2026-11-10 12:00", "2026-11-09T21:00:00-06:00", "waiting"),
        ("2026-11-10 12:00", "2026-11-10T09:00:05-06:00", "missing"),
        # Before 05:00 it is still the previous lived day, and its night is the one before.
        ("2026-11-11 02:00", "2026-11-10T21:00:00-06:00", "missing"),
    ],
)
def test_waiting_until_the_morning_sync(core, clock, now, synced, state):
    clock.set(at(now))
    # Pressure alone is not watch data.
    core.health._merge(NIGHT, {"pressure_hpa": 1012})
    if synced:
        core.db.put("health.last_sync", synced)
    found = check(core)
    assert (found.state, found.night) == (state, NIGHT)


def test_failed_sync_and_no_watch(core):
    core.health.error = "Garmin pull failed: TimeoutError"
    assert check(core).state == "failed"
    core.health.adapter = UnconfiguredHealth()
    assert check(core).state == "unconfigured"


def test_the_health_route_carries_it(client, tokens):
    found = client.get("/api/health-data", headers=tokens("web")).json()["check"]
    assert found["state"] == "complete" and found["night"] == NIGHT
