"""Metrics that need nothing installed."""

from sunny_os_core.adapters.system import PrometheusSystem
from sunny_os_core.config import Settings
from sunny_os_core.network import endpoints_for


async def test_this_computer_and_the_hermes_machine():
    async def stats():
        return {"cpu_percent": 12.34, "memory": {"percent": 50}, "disk": {"percent": 250}}

    found = {
        h.name: h for h in await PrometheusSystem({"PC": "local", "NAS": "hermes"}, stats).hosts()
    }
    assert found["PC"].online and found["PC"].ram is not None and found["PC"].disk is not None
    nas = found["NAS"]
    assert (nas.online, nas.cpu, nas.ram, nas.disk) == (True, 12.3, 50.0, 100.0)


async def test_a_silent_hermes_is_offline():
    async def broken():
        raise RuntimeError("down")

    [host] = await PrometheusSystem({"NAS": "hermes"}, broken).hosts()
    assert host.online is False


def test_the_two_words_are_not_secrets_and_are_on_the_map():
    settings = Settings(
        _env_file=None,
        HERMES_URL="http://nas.home.arpa:9119",
        SUNNY_OS_METRICS_TARGETS="PC=local,NAS=hermes,Box=http://box:9100/metrics",
    )
    assert "local" not in settings.secret_values and "hermes" not in settings.secret_values
    assert "http://box:9100/metrics" in settings.secret_values
    urls = {e.label: e.url for e in endpoints_for(settings) if e.service == "metrics"}
    assert urls == {
        "PC": "http://localhost",
        "NAS": "http://nas.home.arpa:9119",
        "Box": "http://box:9100/metrics",
    }
