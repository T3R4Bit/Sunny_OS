"""Weather and barometric pressure (OpenWeatherMap)."""

from __future__ import annotations

import abc
import math
from dataclasses import dataclass
from datetime import timedelta

import httpx

from ..clock import Clock
from . import SourceError, Unconfigured


@dataclass
class Weather:
    location: str
    temp_f: float
    conditions: str
    high_f: float
    low_f: float
    tomorrow: str
    pressure_hpa: float


class WeatherAdapter(abc.ABC):
    mode = "real"

    @abc.abstractmethod
    async def current(self) -> Weather: ...


class UnconfiguredWeather(WeatherAdapter):
    mode = "unconfigured"

    async def current(self) -> Weather:
        raise Unconfigured("Set OPENWEATHER_API_KEY, PARHELION_LAT and PARHELION_LON")


class OpenWeather(WeatherAdapter):
    BASE = "https://api.openweathermap.org/data/2.5"

    def __init__(self, key: str, lat: str, lon: str, clock: Clock) -> None:
        self.params = {"lat": lat, "lon": lon, "appid": key, "units": "imperial"}
        self.clock = clock

    async def current(self) -> Weather:
        try:
            async with httpx.AsyncClient(timeout=15) as client:
                now = await client.get(f"{self.BASE}/weather", params=self.params)
                now.raise_for_status()
                later = await client.get(f"{self.BASE}/forecast", params=self.params)
                later.raise_for_status()
            return self.parse(now.json(), later.json())
        except (httpx.HTTPError, KeyError, ValueError) as error:
            raise SourceError(f"weather fetch failed: {type(error).__name__}") from None

    def parse(self, now: dict, forecast: dict) -> Weather:
        today = self.clock.now().date()
        tomorrow = today + timedelta(days=1)
        by_day: dict = {today: [], tomorrow: []}
        for slot in forecast["list"]:
            moment = self.clock.now().fromtimestamp(slot["dt"], self.clock.tz)
            if moment.date() in by_day:
                by_day[moment.date()].append(slot)
        temps = [s["main"]["temp"] for s in by_day[today]] + [now["main"]["temp"]]
        next_day = by_day[tomorrow]
        summary = "No forecast"
        if next_day:
            noon = next_day[len(next_day) // 2]
            high = max(s["main"]["temp_max"] for s in next_day)
            low = min(s["main"]["temp_min"] for s in next_day)
            summary = f"{noon['weather'][0]['description']}, {high:.0f}/{low:.0f}F"
        return Weather(
            location=now.get("name") or "Home",
            temp_f=now["main"]["temp"],
            conditions=now["weather"][0]["description"],
            high_f=max(temps),
            low_f=min(temps),
            tomorrow=summary,
            # Sea-level pressure, comparable across days.
            pressure_hpa=now["main"]["pressure"],
        )


class FixtureWeather(WeatherAdapter):
    mode = "fixture"

    def __init__(self, clock: Clock) -> None:
        self.clock = clock

    async def current(self) -> Weather:
        day = self.clock.now().date().toordinal()
        temp = 52 + 9 * math.sin(day / 5)
        return Weather(
            location="Fixture City",
            temp_f=round(temp, 1),
            conditions="broken clouds",
            high_f=round(temp + 6),
            low_f=round(temp - 11),
            tomorrow=f"light rain, {temp + 3:.0f}/{temp - 9:.0f}F",
            pressure_hpa=round(fixture_pressure(day)),
        )


def fixture_pressure(ordinal: int) -> float:
    return 1015 + 8 * math.sin(ordinal / 2.3) + 3 * math.sin(ordinal / 0.9)
