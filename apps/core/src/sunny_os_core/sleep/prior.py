"""Time prior: bedtime and wake windows learned from recorded nights."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time
from statistics import median

DEFAULT_BED = time(23, 0)
DEFAULT_WAKE = time(7, 30)
MIN_NIGHTS = 5
LEAD_MINUTES = 60


def _from_noon(moment: time) -> int:
    """Minutes after noon, so evenings and small hours sort in order."""
    return (moment.hour * 60 + moment.minute - 720) % 1440


def _to_time(minutes: float) -> time:
    total = (int(minutes) + 720) % 1440
    return time(total // 60, total % 60)


@dataclass(frozen=True)
class TimePrior:
    bedtime: time = DEFAULT_BED
    wake: time = DEFAULT_WAKE
    nights: int = 0

    def in_window(self, moment: datetime) -> bool:
        start = (_from_noon(self.bedtime) - LEAD_MINUTES) % 1440
        return start <= _from_noon(moment.timetz().replace(tzinfo=None)) <= _from_noon(self.wake)

    @classmethod
    def learn(cls, nights: list[tuple[datetime, datetime]]) -> TimePrior:
        if len(nights) < MIN_NIGHTS:
            return cls(nights=len(nights))
        return cls(
            bedtime=_to_time(median(_from_noon(start.time()) for start, _ in nights)),
            wake=_to_time(median(_from_noon(end.time()) for _, end in nights)),
            nights=len(nights),
        )
