"""Sunny Readiness: a weighted composite. Weights come from PARHELION_READINESS_WEIGHTS.

The component formulas are Parhelion's own; the original is in the private rebuild guide (see
docs/BLOCKERS.md).
"""

from __future__ import annotations

from statistics import mean, median

from ..schemas import HealthDay, ReadinessComponent

SLEEP_TARGET_MINUTES = 480


def _clip(value: float) -> int:
    return round(max(0.0, min(100.0, value)))


def components(day: HealthDay, history: list[HealthDay]) -> dict[str, int | None]:
    """``history`` is earlier days, oldest first."""
    out: dict[str, int | None] = {
        "sleep_duration": None
        if day.sleep_minutes is None
        else _clip(day.sleep_minutes / SLEEP_TARGET_MINUTES * 100),
        "sleep_quality": day.sleep_quality,
        "body_battery": day.body_battery,
        "stress": None if day.stress is None else _clip(100 - day.stress),
        "resting_hr": None,
        "training_load": None,
    }
    rates = [d.resting_hr for d in history[-30:] if d.resting_hr is not None]
    if day.resting_hr is not None and len(rates) >= 7:
        out["resting_hr"] = _clip(100 - max(0.0, day.resting_hr - median(rates)) * 8)
    loads = [d.training_load for d in [*history[-27:], day] if d.training_load is not None]
    if day.training_load is not None and len(loads) >= 14:
        chronic = mean(loads)
        if chronic > 0:
            out["training_load"] = _clip(100 - abs(mean(loads[-7:]) / chronic - 1) * 100)
    return out


def readiness(
    day: HealthDay, history: list[HealthDay], weights: dict[str, float]
) -> tuple[int | None, list[ReadinessComponent]]:
    scores = components(day, history)
    parts = [
        ReadinessComponent(name=name, score=score, weight=weights.get(name, 0.0))
        for name, score in scores.items()
    ]
    present = [(p.score, p.weight) for p in parts if p.score is not None and p.weight > 0]
    total = sum(w for _, w in present)
    # Without last night's sleep the number would mislead, so there is none.
    if day.sleep_minutes is None or not total:
        return None, parts
    return round(sum(s * w for s, w in present) / total), parts
