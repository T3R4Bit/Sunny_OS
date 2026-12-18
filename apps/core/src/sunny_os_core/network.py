"""Which machines core talks to, worked out from its own settings, and the devices the owner
listed. Nothing is scanned.

Only a host name and port leave this module. The rest of an address (a user, a path, a query, a
topic or a webhook) can hold a secret and is dropped.
"""

from __future__ import annotations

import ipaddress
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from urllib.parse import urlsplit

from .config import Settings
from .schemas import (
    Capability,
    Machine,
    NetworkHost,
    NetworkMap,
    NetworkScope,
    NetworkService,
)

TAILNET = (
    ipaddress.ip_network("100.64.0.0/10"),
    ipaddress.ip_network("fd7a:115c:a1e0::/48"),
)
#: Names that mean the machine core runs on (a container counts its Docker host as that).
SAME_MACHINE = ("localhost", "host.docker.internal")
LAN_ENDINGS = (".local", ".lan", ".home.arpa", ".internal")
#: Kept in folders on core's own machine.
FOLDERS = ("vault", "projects", "money")
SCOPES: tuple[NetworkScope, ...] = ("core", "tailnet", "lan", "internet")


@dataclass(frozen=True)
class Endpoint:
    service: str
    url: str
    #: The owner's name for the machine, where a setting gives one.
    label: str = ""


def host_scope(host: str) -> NetworkScope:
    """Judged from the name or address alone; no lookup is made."""
    name = host.lower().rstrip(".")
    try:
        ip = ipaddress.ip_address(name)
    except ValueError:
        if name in SAME_MACHINE or name.endswith(".localhost"):
            return "core"
        if name.endswith(".ts.net"):
            return "tailnet"
        # An all-number name is an address in an old spelling, not a machine on this network.
        if name.endswith(LAN_ENDINGS) or ("." not in name and not _numeric(name)):
            return "lan"
        return "internet"
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    if ip.is_loopback or ip.is_unspecified:
        return "core"
    if any(ip.version == net.version and ip in net for net in TAILNET):
        return "tailnet"
    return "lan" if ip.is_private else "internet"


def _numeric(name: str) -> bool:
    return name.isdigit() or name.startswith("0x")


def _is_address(name: str) -> bool:
    return name.replace(".", "").isdigit() or ":" in name


def address(url: str) -> tuple[str, int | None] | None:
    try:
        parts = urlsplit(url.strip())
        if parts.scheme not in ("http", "https", "webcal") or not parts.hostname:
            return None
        return parts.hostname, parts.port
    except ValueError:
        return None


def endpoints_for(settings: Settings) -> list[Endpoint]:
    """Every address core is set up to call. Fixtures describe a made-up homelab."""
    if settings.fixtures:
        nas = "http://nas.example.ts.net"
        return [
            Endpoint("hermes", f"{nas}:9119"),
            Endpoint("metrics", f"{nas}:9100", "TrueNAS"),
            Endpoint("metrics", "http://m700.example.ts.net:9100", "M-700"),
            Endpoint("metrics", "http://llm.example.ts.net:9100", "LLM server"),
            Endpoint("calendar", "https://calendar.example.com"),
            Endpoint("weather", "https://api.openweathermap.org"),
            Endpoint("garmin", "https://connect.garmin.com"),
            Endpoint("homeassistant", "http://homeassistant.example.ts.net:8123"),
            Endpoint("stt", f"{nas}:8000"),
            Endpoint("tts", f"{nas}:8880"),
            Endpoint("search", f"{nas}:8888"),
        ]
    s = settings
    found = [
        Endpoint("hermes", s.hermes_url),
        Endpoint("homeassistant", s.homeassistant_url),
        *(Endpoint("calendar", url) for url in s.calendar_urls),
        Endpoint("stt", s.stt_url),
        Endpoint("tts", s.tts_url),
        Endpoint("search", s.search_url),
    ]
    for key, url in s.metric_endpoints.items():
        if url == "local":
            url = "http://localhost"
        elif url == "hermes":
            url = s.hermes_url
        found.append(Endpoint("metrics", url, key.split("/")[0]))
    if s.openweather_key.get_secret_value() and s.lat and s.lon:
        found.append(Endpoint("weather", "https://api.openweathermap.org"))
        found.append(Endpoint("weather", "https://api.open-meteo.com"))
    if s.garmin_email and s.garmin_password.get_secret_value():
        found.append(Endpoint("garmin", "https://connect.garmin.com"))
    return [e for e in found if e.url]


def build(
    endpoints: list[Endpoint],
    capabilities: list[Capability],
    online: dict[str, bool],
    scrub: Callable[[str], str],
    machines: Sequence[Machine] = (),
) -> NetworkMap:
    """``online`` is the latest word on each machine that reports metrics, by its label."""
    known = {c.id: c for c in capabilities}
    hosts: dict[str, NetworkHost] = {
        "": NetworkHost(name="This machine", address="", scope="core", services=[])
    }
    placed: set[str] = set()

    def add(key: str, service: str, port: int | None) -> None:
        capability = known.get(service)
        if not capability or capability.status == "not_configured":
            return
        placed.add(service)
        host = hosts[key]
        if any(s.id == service and s.port == port for s in host.services):
            return
        status = capability.status
        # The metrics check covers every machine at once; each machine has its own answer.
        if service == "metrics" and host.online is not None:
            status = "connected" if host.online else "failing"
        host.services.append(
            NetworkService(
                id=service,
                name=capability.name,
                status=status,
                port=port,
                fixture=capability.fixture,
            )
        )

    # Labelled machines first, so they keep the owner's name for them.
    for endpoint in sorted(endpoints, key=lambda e: not e.label):
        found = address(endpoint.url)
        if not found:
            continue
        name, port = found
        scope = host_scope(name)
        key = "" if scope == "core" else name.lower()
        if key not in hosts:
            short = name if _is_address(name) or scope == "internet" else name.split(".")[0]
            hosts[key] = NetworkHost(
                name=scrub(endpoint.label or short), address=scrub(name), scope=scope, services=[]
            )
        if endpoint.label in online:
            hosts[key].online = online[endpoint.label]
        add(key, endpoint.service, port)
    for service in FOLDERS:
        add("", service, None)

    for machine in machines:
        _place(machine, hosts)

    ordered = sorted(
        (h for key, h in hosts.items() if h.services or h.machine_id or not key),
        key=lambda h: (SCOPES.index(h.scope), h.name.lower()),
    )
    return NetworkMap(
        hosts=ordered,
        unplaced=[c.name for c in capabilities if c.id not in placed],
    )


def _place(machine: Machine, hosts: dict[str, NetworkHost]) -> None:
    """Put a listed device on the map, joined with what core already calls on it.

    Core may know one machine by several addresses; the owner's list says they are the same. The
    device marked as core's own is drawn where core runs.
    """
    names = {machine.name.lower(), *(a.lower() for a in machine.addresses)}

    def same(key: str, host: NetworkHost) -> bool:
        if key in names:
            return True
        # ``nas.example.ts.net`` is the device Tailscale calls ``nas``.
        near = host.scope in ("tailnet", "lan") and not _is_address(key)
        return near and (key.split(".")[0] in names or host.name.lower() in names)

    found = [k for k, h in hosts.items() if k and not h.machine_id and same(k, h)]
    # Core's own folders join the device the owner says core runs on, which keeps its own name.
    if machine.core and "" in hosts and not hosts[""].machine_id:
        found.append("")
    if not found:
        scope = host_scope(machine.addresses[0])
        key = "" if scope == "core" else machine.addresses[0].lower()
        if key not in hosts:
            hosts[key] = NetworkHost(
                name=machine.name, address=machine.addresses[0], scope=scope, services=[]
            )
        found = [key]
    host, *others = (hosts[k] for k in found)
    for key, other in zip(found[1:], others, strict=True):
        host.services += other.services
        if other.online is not None:
            host.online = bool(host.online or other.online)
        del hosts[key]
    if found[0] or machine.core:
        host.name = machine.name
    if machine.core:
        host.scope = "core"
        host.address = host.address or machine.addresses[0]
    host.machine_id = machine.id
