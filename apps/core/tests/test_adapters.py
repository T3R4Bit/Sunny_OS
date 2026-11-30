"""Parsers of the real adapters, on sample payloads. None of this has met a live service."""

from datetime import date

import httpx
import pytest
from sunny_os_core.adapters import SourceError
from sunny_os_core.adapters.calendar import IcsCalendar
from sunny_os_core.adapters.system import PrometheusSystem
from sunny_os_core.adapters.weather import OpenWeather
from sunny_os_core.health.adapter import parse_garmin
from sunny_os_core.money.csv_import import CsvMoney

from .conftest import at

ICS = """BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//EN
BEGIN:VEVENT
UID:class-1
DTSTART:20261109T143000Z
DTEND:20261109T154500Z
RRULE:FREQ=WEEKLY;COUNT=3
SUMMARY:ACCT 2100
LOCATION:Coles 112
END:VEVENT
END:VCALENDAR
"""


def test_ics_expands_recurrences_in_local_time(clock):
    events = IcsCalendar([], clock).parse(ICS, at("2026-11-16 00:00"), at("2026-11-16 23:59"))
    assert [(e.title, e.start[11:16], e.location) for e in events] == [
        ("ACCT 2100", "08:30", "Coles 112")
    ]


def test_weather_parse(clock):
    clock.set(at("2026-11-10 08:00"))

    def slot(when, temp, text):
        return {
            "dt": int(at(when).timestamp()),
            "main": {"temp": temp, "temp_max": temp + 1, "temp_min": temp - 1},
            "weather": [{"description": text}],
        }

    weather = OpenWeather("k", "1", "2", clock).parse(
        {"name": "Town", "main": {"temp": 50, "pressure": 1009}, "weather": [{"description": "x"}]},
        {"list": [slot("2026-11-10 14:00", 61, "sun"), slot("2026-11-11 12:00", 55, "rain")]},
    )
    assert (weather.high_f, weather.low_f, weather.pressure_hpa) == (61, 50, 1009)
    assert weather.tomorrow == "rain, 56/54F"


def test_prometheus_cpu_needs_two_samples():
    adapter = PrometheusSystem({})

    def sample(idle, busy):
        return (
            f'node_cpu_seconds_total{{cpu="0",mode="idle"}} {idle}\n'
            f'node_cpu_seconds_total{{cpu="0",mode="user"}} {busy}\n'
            "node_memory_MemTotal_bytes 1000\nnode_memory_MemAvailable_bytes 250\n"
            'nvidia_smi_utilization_gpu_ratio{uuid="a"} 0.4\n'
        )

    first = adapter.read("host", sample(100, 100))
    assert first.cpu is None and first.ram == 75 and first.gpu == 40
    assert adapter.read("host", sample(130, 170)).cpu == 70


def test_garmin_day_files_under_the_night_it_began():
    record = parse_garmin(
        date(2026, 11, 11),
        {
            "dailySleepDTO": {
                "sleepTimeSeconds": 25920,
                "sleepScores": {"overall": {"value": 81}},
                "sleepStartTimestampGMT": 1_794_000_000_000,
                "sleepEndTimestampGMT": 1_794_026_000_000,
            }
        },
        {"restingHeartRate": 54, "averageStressLevel": -1},
        [{"generic": {"vo2MaxPreciseValue": 47.2}}],
        None,
    )
    assert record.day.day == "2026-11-10"
    assert (record.day.sleep_minutes, record.day.sleep_quality) == (432, 81)
    assert record.day.stress is None and record.day.resting_hr == 54
    assert record.sleep_start and record.sleep_end


async def test_csv_import_dedupes_overlapping_exports(tmp_path):
    header = "Date,Account,Description,Category,Amount\n"
    row = '11/02/2026,chk,Market,groceries,"-$1,042.10"\n'
    (tmp_path / "transactions-a.csv").write_text(header + row + row, "utf-8")
    (tmp_path / "transactions-b.csv").write_text(header + row, "utf-8")
    (tmp_path / "accounts.csv").write_text(
        "name,kind,balance,as_of\nChecking,checking,(12.50),2026-11-02\n", "utf-8"
    )
    money = CsvMoney(str(tmp_path))
    rows = await money.transactions(date(2026, 1, 1))
    assert [r.amount for r in rows] == [-1042.10, -1042.10]
    assert (await money.accounts())[0].balance == -12.50
    (tmp_path / "transactions-c.csv").write_text(header + "bad,chk,x,y,1\n", "utf-8")
    with pytest.raises(SourceError, match="line 2"):
        await money.transactions(date(2026, 1, 1))


def _calendar(clock, urls):
    def answer(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/good.ics":
            return httpx.Response(200, text=ICS)
        if request.url.path == "/page":
            return httpx.Response(200, text="<html>sign in</html>")
        return httpx.Response(401)

    return IcsCalendar(urls, clock, httpx.MockTransport(answer))


GOOD = "https://calendar.test/good.ics"
DENIED = "https://calendar.test/secret-token.ics"
PAGE = "https://calendar.test/page"


async def test_one_bad_calendar_link_keeps_the_others(clock):
    calendar = _calendar(clock, [DENIED, GOOD, PAGE])
    span = (at("2026-11-16 00:00"), at("2026-11-16 23:59"))
    assert [e.title for e in await calendar.events(*span)] == ["ACCT 2100"]
    with pytest.raises(SourceError) as failure:
        await calendar.check(*span)
    assert str(failure.value) == (
        "calendar fetch failed for 2 of 3 (link 1: HTTP 401, link 3: ValueError)"
    )


async def test_calendar_raises_when_every_link_fails(clock):
    calendar = _calendar(clock, [DENIED, "https://calendar.test:bad/x"])
    with pytest.raises(SourceError) as failure:
        await calendar.events(at("2026-11-16 00:00"), at("2026-11-16 23:59"))
    assert "2 of 2" in str(failure.value)
    assert "secret-token" not in str(failure.value)


async def test_pressure_history_sends_a_coarse_location_and_keeps_midday(clock):
    seen = []

    def answer(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        hourly = {
            "time": [
                "2026-11-08T11:00",
                "2026-11-08T12:00",
                "2026-11-09T12:00",
                "2026-11-10T12:00",
            ],
            "pressure_msl": [1000.0, 1012.4, None, 1020.0],
        }
        return httpx.Response(200, json={"hourly": hourly})

    weather = OpenWeather(
        "key-value", "34.123456", "-84.287654", clock, httpx.MockTransport(answer)
    )
    assert await weather.pressure_history() == {"2026-11-08": 1012.0}
    sent = dict(seen[0].url.params)
    assert (sent["latitude"], sent["longitude"]) == ("34.1", "-84.3")
    assert "key-value" not in str(seen[0].url)
