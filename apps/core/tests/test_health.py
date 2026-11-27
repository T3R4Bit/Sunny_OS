"""Health hints are facts: never "should", never "!", never an emoji."""

import ast
import random
import re
from datetime import date, timedelta
from pathlib import Path

import parhelion_core.health.hints as hints_module
from parhelion_core.health.hints import hints
from parhelion_core.health.readiness import readiness
from parhelion_core.money import analysis  # noqa: F401 - import smoke
from parhelion_core.schemas import HealthDay

EMOJI = re.compile(
    "[\U0001f000-\U0001faff\U00002600-\U000027bf\U00002b00-\U00002bff\U0001f1e6-\U0001f1ff←-⇿️‼⁉]"
)


def assert_factual(text: str) -> None:
    assert "should" not in text.lower(), text
    assert "!" not in text, text
    assert not EMOJI.search(text), text


def random_days(rng: random.Random, count: int) -> list[HealthDay]:
    def maybe(value):
        return None if rng.random() < 0.15 else value

    start = date(2026, 1, 1)
    return [
        HealthDay(
            day=(start + timedelta(days=i)).isoformat(),
            sleep_minutes=maybe(rng.randint(120, 640)),
            sleep_quality=maybe(rng.randint(10, 100)),
            resting_hr=maybe(rng.randint(40, 90)),
            vo2max=maybe(round(rng.uniform(30, 60), 1)),
            pressure_hpa=maybe(rng.uniform(985, 1045)),
            migraine=rng.choice([True, False, None]),
        )
        for i in range(count)
    ]


def test_generated_hints_are_factual():
    rng = random.Random(7)
    produced: set[str] = set()
    for _ in range(600):
        for hint in hints(random_days(rng, rng.randint(0, 60))):
            assert_factual(hint)
            produced.add(re.sub(r"[\d.]+", "N", hint))
    # Every template has to be exercised, or the check proves little.
    for fragment in ("Sleep averaged", "Resting HR", "Pressure", "migraine days", "max moved"):
        assert any(fragment in p for p in produced), fragment


def test_hint_source_strings_are_factual():
    tree = ast.parse(Path(hints_module.__file__).read_text("utf-8"))
    docstring = ast.get_docstring(tree)
    for node in ast.walk(tree):
        if (
            isinstance(node, ast.Constant)
            and isinstance(node.value, str)
            and node.value != docstring
        ):
            assert_factual(node.value)


def test_hint_check_catches_bad_strings():
    for bad in ("You should sleep more", "Great job!", "Rested \U0001f634"):
        try:
            assert_factual(bad)
        except AssertionError:
            continue
        raise AssertionError(bad)


def test_readiness_needs_sleep_and_follows_weights():
    day = HealthDay(day="2026-01-01", sleep_minutes=480, sleep_quality=50)
    weights = {"sleep_duration": 1.0, "sleep_quality": 1.0}
    score, parts = readiness(day, [], weights)
    assert score == 75
    assert {p.name for p in parts if p.score is not None} == {"sleep_duration", "sleep_quality"}
    assert readiness(day, [], {"sleep_quality": 1.0})[0] == 50
    assert readiness(HealthDay(day="2026-01-02", sleep_quality=90), [], weights)[0] is None


async def test_backfill_runs_once(core):
    assert await core.health.backfill() is True
    assert await core.health.backfill() is False
    assert len(core.db.all("SELECT * FROM health_days")) > 360


async def test_sync_is_twice_a_day(core, clock):
    from .conftest import at

    clock.set(at("2026-11-10 08:00"))
    assert core.health.due_slot() is None
    clock.set(at("2026-11-10 09:05"))
    assert await core.health.scheduled_sync() is True
    clock.set(at("2026-11-10 15:00"))
    assert await core.health.scheduled_sync() is False
    clock.set(at("2026-11-10 21:00"))
    assert await core.health.scheduled_sync() is True


async def test_pressure_is_captured_once_per_logging_day(core, clock):
    from .conftest import at

    clock.set(at("2026-11-10 10:00"))
    assert await core.health.capture_pressure() is True
    assert await core.health.capture_pressure() is False
    clock.set(at("2026-11-11 04:00"))
    assert await core.health.capture_pressure() is False
    clock.set(at("2026-11-11 06:00"))
    assert await core.health.capture_pressure() is True
