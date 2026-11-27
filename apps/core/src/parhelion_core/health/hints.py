"""Factual statements about the data. No advice, no urgency, no decoration."""

from __future__ import annotations

from statistics import mean, median

from ..schemas import HealthDay


def hm(minutes: float) -> str:
    total = round(minutes)
    return f"{total // 60}h{total % 60:02d}"


def hints(days: list[HealthDay]) -> list[str]:
    """``days`` oldest first; the last entry is the current logging day."""
    if not days:
        return []
    out: list[str] = []
    today = days[-1]
    month = days[-30:]
    week = [d.sleep_minutes for d in days[-7:] if d.sleep_minutes is not None]
    base = [d.sleep_minutes for d in month if d.sleep_minutes is not None]
    if len(week) >= 4 and len(base) >= 14:
        delta = mean(week) - mean(base)
        if abs(delta) >= 20:
            direction = "above" if delta > 0 else "under"
            out.append(
                f"Sleep averaged {hm(mean(week))} over 7 days, "
                f"{round(abs(delta))} min {direction} the 30-day average."
            )
    rates = [d.resting_hr for d in month[:-1] if d.resting_hr is not None]
    if today.resting_hr is not None and len(rates) >= 7:
        delta = today.resting_hr - median(rates)
        if abs(delta) >= 3:
            direction = "above" if delta > 0 else "below"
            out.append(
                f"Resting HR {today.resting_hr}, {abs(delta):.0f} bpm {direction} "
                "the 30-day median."
            )
    pressures = [d.pressure_hpa for d in days[-2:] if d.pressure_hpa is not None]
    if len(pressures) == 2 and abs(pressures[1] - pressures[0]) >= 6:
        verb = "rose" if pressures[1] > pressures[0] else "fell"
        out.append(
            f"Pressure {verb} {abs(pressures[1] - pressures[0]):.0f} hPa since the previous day."
        )
    migraine_days = [d for d in days if d.migraine and d.sleep_minutes is not None]
    if len(migraine_days) >= 3:
        short = sum(1 for d in migraine_days if (d.sleep_minutes or 0) < 360)
        out.append(
            f"{short} of {len(migraine_days)} logged migraine days followed nights under 6h00."
        )
    values = [d.vo2max for d in days if d.vo2max is not None]
    if len(values) >= 2 and abs(values[-1] - values[0]) >= 0.5:
        out.append(f"VO2 max moved from {values[0]:.1f} to {values[-1]:.1f} over the period shown.")
    return out
