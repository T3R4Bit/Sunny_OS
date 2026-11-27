from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient
from parhelion_core.app import create_app
from parhelion_core.auth import PRESETS
from parhelion_core.clock import FakeClock
from parhelion_core.config import Settings
from parhelion_core.container import Core
from parhelion_core.db import Database
from parhelion_core.hermes.fixture import FixtureHermes

TZ = ZoneInfo("America/Chicago")


def at(text: str) -> datetime:
    """``2026-11-10 23:00`` in the test timezone."""
    return datetime.fromisoformat(text).replace(tzinfo=TZ)


@pytest.fixture
def clock() -> FakeClock:
    return FakeClock(at("2026-11-10 12:00"))


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(
        _env_file=None,
        PARHELION_FIXTURES=True,
        PARHELION_DATA_DIR=tmp_path / "data",
        PARHELION_VAULT_DIR=tmp_path / "vault",
        PARHELION_TIMEZONE="America/Chicago",
    )


@pytest.fixture
def core(settings, clock) -> Core:
    hermes = FixtureHermes(clock, speed=50, replay=False)
    return Core(settings, clock=clock, db=Database(":memory:"), hermes=hermes)


@pytest.fixture
def client(core):
    app = create_app(core=core)
    with TestClient(app, base_url="https://testserver", client=("100.64.0.5", 50000)) as c:
        yield c


@pytest.fixture
def tokens(core, client):
    """``tokens("kiosk")`` -> Authorization headers for a new device with that preset."""

    def make(preset: str) -> dict[str, str]:
        _, token = core.auth.create(f"test {preset}", PRESETS[preset])
        return {"Authorization": f"Bearer {token}"}

    return make
