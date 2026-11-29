"""The registry: honest states, expiry dates, and never a secret value."""

import asyncio

import pytest
from sunny_os_core.adapters import SourceError
from sunny_os_core.capabilities import CapabilityRegistry, Integration, Pending
from sunny_os_core.config import Settings
from sunny_os_core.container import Core
from sunny_os_core.db import Database
from sunny_os_core.hermes.unconfigured import UnconfiguredHermes

SECRETS = {
    "HERMES_URL": "http://hermes-host.example:9119",
    "HERMES_DASHBOARD_SESSION_TOKEN": "hermes-token-value-0123456789abcdef",
    "SUNNY_OS_ICS_URLS": "https://cal.example/private-abc123/basic.ics",
    "OPENWEATHER_API_KEY": "weather-key-value",
    "GARMIN_EMAIL": "owner@example.org",
    "GARMIN_PASSWORD": "garmin-password-value",
    "SUNNY_OS_WARREN_URL": "http://warren.example/api",
    "SUNNY_OS_WARREN_TOKEN": "warren-token-value",
    "SUNNY_OS_METRICS_TARGETS": "NAS=http://nas.example:9100/metrics",
    "SUNNY_OS_NTFY_URL": "https://ntfy-private.example",
    "SUNNY_OS_NTFY_TOPIC": "ntfy-topic-value",
    "SUNNY_OS_NTFY_TOKEN": "ntfy-token-value",
    "SUNNY_OS_DISCORD_WEBHOOK_URL": "https://discord.com/api/webhooks/9/discord-hook-value",
}


def private_values() -> list[str]:
    values = [v for k, v in SECRETS.items() if k != "SUNNY_OS_METRICS_TARGETS"]
    return [*values, "http://nas.example:9100/metrics"]


def integration(name, probe=None, mode="real", missing="Set IT"):
    async def fine():
        return None

    return Integration(name, name.title(), lambda: mode, ("THE_SETTING",), probe or fine, missing)


def raising(error):
    async def probe():
        raise error

    return probe


def registry(clock, integrations, secrets=(), expiry=None, timeout=1.0):
    return CapabilityRegistry(
        Database(":memory:"), clock, integrations, list(secrets), expiry or {}, timeout
    )


def by_id(found):
    return {c.id: c for c in found.list()}


async def test_states_and_check_times(clock):
    async def slow():
        await asyncio.sleep(5)

    found = registry(
        clock,
        [
            integration("good"),
            integration("bad", raising(SourceError("answered HTTP 500"))),
            integration("odd", raising(KeyError("secret-in-message"))),
            integration("slow", slow),
            integration("waiting", raising(Pending("waiting for the first sync"))),
            integration("off", mode="unconfigured"),
        ],
        timeout=0.05,
    )
    before = by_id(found)
    assert {c.status for c in before.values()} == {"unchecked", "not_configured"}
    assert all(c.last_checked is None for c in before.values())

    await found.check()
    after = by_id(found)
    assert {k: c.status for k, c in after.items()} == {
        "good": "connected",
        "bad": "failing",
        "odd": "failing",
        "slow": "failing",
        "waiting": "unchecked",
        "off": "not_configured",
    }
    assert after["good"].last_checked == after["good"].last_ok == "2026-11-10T12:00:00-06:00"
    assert after["bad"].detail == "answered HTTP 500" and after["bad"].last_ok is None
    assert after["odd"].detail == "KeyError"
    assert after["off"].detail == "Set IT"


async def test_last_good_time_is_kept_through_a_failure(clock):
    broken = {"now": False}

    async def probe():
        if broken["now"]:
            raise SourceError("down")

    found = registry(clock, [integration("x", probe)])
    await found.check()
    broken["now"] = True
    clock.advance(hours=1)
    assert found.due()
    await found.check_due()
    [item] = found.list()
    assert item.status == "failing"
    assert item.last_ok == "2026-11-10T12:00:00-06:00"
    assert item.last_checked == "2026-11-10T13:00:00-06:00"
    assert not found.due()


async def test_error_text_is_scrubbed(clock):
    hook = "https://discord.com/api/webhooks/9/discord-hook-value"
    leak = SourceError(f"refused weather-key-value at {hook}?token=abc " + "y" * 500)
    found = registry(clock, [integration("x", raising(leak))], ["weather-key-value", hook])
    await found.check()
    [item] = found.list()
    assert "weather-key-value" not in item.detail and "discord-hook-value" not in item.detail
    assert "abc" not in item.detail and len(item.detail) <= 200


def test_key_expiry(clock, caplog):
    found = registry(
        clock,
        [integration("a"), integration("b"), integration("c")],
        expiry={"a": "2026-11-20", "b": "2026-11-01", "c": "pasted-a-key-here", "zz": "2027-01-01"},
    )
    items = by_id(found)
    assert (items["a"].key_expires, items["a"].expires_in_days) == ("2026-11-20", 10)
    assert items["b"].expires_in_days == -9
    assert items["c"].key_expires is None
    assert "pasted-a-key-here" not in caplog.text


async def test_fixtures_report_every_integration(core):
    await core.capabilities.check()
    items = {c.id: c for c in core.capabilities.list()}
    assert set(items) == {
        "hermes",
        "calendar",
        "weather",
        "garmin",
        "money",
        "warren",
        "metrics",
        "vault",
        "projects",
        "stt",
        "tts",
        "ntfy",
        "discord",
        "homeassistant",
    }
    assert items["homeassistant"].status == "not_configured"
    assert items["calendar"].status == items["ntfy"].status == "connected"
    assert items["ntfy"].fixture
    # Checking sends nothing.
    assert core.notifier.channels["ntfy"].sent == []


@pytest.fixture
def real(tmp_path, clock):
    """A real-mode core with every secret set. Nothing is started and nothing is called."""
    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=False,
        SUNNY_OS_DATA_DIR=tmp_path / "data",
        SUNNY_OS_VAULT_DIR=tmp_path / "vault",
        **SECRETS,
    )
    return Core(settings, clock=clock, db=Database(":memory:"), hermes=UnconfiguredHermes())


def test_the_list_carries_setting_names_and_no_values(real):
    payload = "".join(c.model_dump_json() for c in real.capabilities.list())
    assert "SUNNY_OS_NTFY_TOPIC" in payload
    for value in private_values():
        assert value not in payload
    for value in private_values():
        assert value not in real.capabilities.scrub(f"failed near {value} today")


def test_unset_integrations_are_not_configured(tmp_path, clock):
    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=False,
        SUNNY_OS_DATA_DIR=tmp_path,
        SUNNY_OS_VAULT_DIR=tmp_path / "vault",
    )
    bare = Core(settings, clock=clock, db=Database(":memory:"))
    items = {c.id: c for c in bare.capabilities.list()}
    assert items.pop("vault").status == "unchecked"
    assert {c.status for c in items.values()} == {"not_configured"}
    assert all(c.detail for c in items.values())
