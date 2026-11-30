"""The network map: built from settings, never leaking more than a host name and port."""

import pytest
from sunny_os_core.config import Settings
from sunny_os_core.container import Core
from sunny_os_core.db import Database
from sunny_os_core.hermes.unconfigured import UnconfiguredHermes
from sunny_os_core.network import address, host_scope


@pytest.mark.parametrize(
    ("host", "scope"),
    [
        ("localhost", "core"),
        ("127.0.0.1", "core"),
        ("::1", "core"),
        ("host.docker.internal", "core"),
        ("caliop.wahoo.ts.net", "tailnet"),
        ("100.101.2.3", "tailnet"),
        ("fd7a:115c:a1e0::1", "tailnet"),
        ("192.168.1.4", "lan"),
        ("::ffff:10.0.0.1", "lan"),
        ("truenas", "lan"),
        ("nas.local", "lan"),
        ("8.8.8.8", "internet"),
        ("ntfy.sh", "internet"),
        ("evil.ts.net.example.com", "internet"),
        ("2130706433", "internet"),
        ("0x7f000001", "internet"),
    ],
)
def test_scope_from_the_name_alone(host, scope):
    assert host_scope(host) == scope


def test_only_the_host_and_port_are_read():
    assert address("https://user:pw@Host.example:8443/hook/secret?t=1") == ("host.example", 8443)
    assert address("not a url") is None
    assert address("file:///etc/passwd") is None
    assert address("http://host:notaport") is None


async def test_fixtures_draw_a_homelab(core):
    await core.capabilities.check()
    await core.widgets.refresh("system")
    found = core.network_map()
    assert found.hosts[0].scope == "core"
    assert {s.id for s in found.hosts[0].services} >= {"vault", "money", "projects"}
    nas = next(h for h in found.hosts if h.name == "TrueNAS")
    assert nas.online and {s.id for s in nas.services} == {
        "hermes",
        "warren",
        "metrics",
        "stt",
        "tts",
    }


SECRETS = {
    "HERMES_URL": "http://hermes-box:9119",
    "HERMES_DASHBOARD_SESSION_TOKEN": "hermes-token-value-0123456789abcdef",
    "SUNNY_OS_ICS_URLS": "https://cal.example/private-abc123/basic.ics",
    "SUNNY_OS_NTFY_URL": "https://admin:hunter22@ntfy.home.arpa/base",
    "SUNNY_OS_NTFY_TOPIC": "ntfy-topic-value",
    "SUNNY_OS_DISCORD_WEBHOOK_URL": "https://discord.com/api/webhooks/9/discord-hook-value",
    "SUNNY_OS_METRICS_TARGETS": "NAS=http://hermes-box:9100/metrics,NAS/gpu=http://hermes-box:9835/m",
}


def test_real_settings_show_hosts_and_no_secrets(tmp_path, clock):
    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=False,
        SUNNY_OS_DATA_DIR=tmp_path,
        SUNNY_OS_VAULT_DIR=tmp_path / "vault",
        **SECRETS,
    )
    real = Core(settings, clock=clock, db=Database(":memory:"), hermes=UnconfiguredHermes())
    found = real.network_map()
    payload = found.model_dump_json()
    for secret in ("hunter22", "admin", "abc123", "topic-value", "hook-value", "0123456789"):
        assert secret not in payload, secret
    box = next(h for h in found.hosts if h.address == "hermes-box")
    assert box.name == "NAS" and box.scope == "lan"
    # Hermes is unconfigured in this core, so it is not drawn.
    assert sorted(s.port for s in box.services if s.id == "metrics") == [9100, 9835]
    assert "Hermes" in found.unplaced


def test_route_scopes(client, tokens):
    assert client.get("/api/network").status_code == 401
    assert client.get("/api/network", headers=tokens("kiosk")).status_code == 403
    assert client.get("/api/network", headers=tokens("phone")).status_code == 403
    assert client.get("/api/network", headers=tokens("web")).json()["hosts"]
