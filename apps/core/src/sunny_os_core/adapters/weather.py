"""Weather and barometric pressure.

Today comes from OpenWeatherMap. Earlier days, which it only sells, come from Open-Meteo
(https://open-meteo.com/en/docs), which needs no key. It is sent the location rounded to one
decimal place, about 11 km.
"""

from __future__ import annotations

import abc
import math
from dataclasses import dataclass
from datetime import date, timedelta

import httpx

from ..clock import Clock
from . import SourceError, Unconfigured

#: How far back pressure is filled in: the most the history service returns.
HISTORY_DAYS = 92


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

    @abc.abstractmethod
    async def pressure_history(self) -> dict[str, float]:
        """Sea-level pressure in hPa at midday, by date, for days before today."""


class UnconfiguredWeather(WeatherAdapter):
    mode = "unconfigured"

    async def current(self) -> Weather:
        raise Unconfigured("Set OPENWEATHER_API_KEY, SUNNY_OS_LAT and SUNNY_OS_LON")

    async def pressure_history(self) -> dict[str, float]:
        raise Unconfigured("Set OPENWEATHER_API_KEY, SUNNY_OS_LAT and SUNNY_OS_LON")


class OpenWeather(WeatherAdapter):
    BASE = "https://api.openweathermap.org/data/2.5"
    HISTORY = "https://api.open-meteo.com/v1/forecast"

    def __init__(
        self,
        key: str,
        lat: str,
        lon: str,
        clock: Clock,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.params = {"lat": lat, "lon": lon, "appid": key, "units": "imperial"}
        self.clock = clock
        self.transport = transport

    async def pressure_history(self) -> dict[str, float]:
        try:
            params: dict[str, str | int] = {
                "latitude": f"{float(self.params['lat']):.1f}",
                "longitude": f"{float(self.params['lon']):.1f}",
                "hourly": "pressure_msl",
                "past_days": HISTORY_DAYS,
                "forecast_days": 1,
                "timezone": str(self.clock.tz),
            }
            async with httpx.AsyncClient(timeout=20, transport=self.transport) as client:
                response = await client.get(self.HISTORY, params=params)
                response.raise_for_status()
            hourly = response.json()["hourly"]
            today = self.clock.now().date().isoformat()
            return {
                moment[:10]: float(round(value))
                for moment, value in zip(hourly["time"], hourly["pressure_msl"], strict=True)
                if moment.endswith("T12:00") and moment[:10] < today and value is not None
            }
        except (httpx.HTTPError, KeyError, TypeError, ValueError) as error:
            raise SourceError(f"pressure history failed: {type(error).__name__}") from None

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

    async def pressure_history(self) -> dict[str, float]:
        today = self.clock.now().date()
        days: list[date] = [today - timedelta(days=n) for n in range(1, HISTORY_DAYS + 1)]
        return {d.isoformat(): float(round(fixture_pressure(d.toordinal()))) for d in days}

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
