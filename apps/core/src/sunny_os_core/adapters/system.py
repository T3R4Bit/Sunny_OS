"""Host metrics.

A target is the address of a Prometheus exporter (node_exporter, nvidia_gpu_exporter), or one of
two words that need nothing installed: ``local`` for this computer and ``hermes`` for the machine
Hermes says it runs on.
"""

from __future__ import annotations

import abc
import math
import re
from collections.abc import Awaitable, Callable
from pathlib import Path

import httpx
import psutil

from ..clock import Clock
from ..schemas import HostStat
from . import Unconfigured

HermesStats = Callable[[], Awaitable[dict]]

_LINE = re.compile(r"^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+([-+0-9.eE]+|NaN)", re.M)
_LABEL = re.compile(r'(\w+)="((?:[^"\\]|\\.)*)"')


def parse_metrics(text: str) -> dict[str, list[tuple[dict[str, str], float]]]:
    out: dict[str, list[tuple[dict[str, str], float]]] = {}
    for name, labels, value in _LINE.findall(text):
        out.setdefault(name, []).append((dict(_LABEL.findall(labels)), float(value)))
    return out


def _percent(value: object) -> float | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    return round(max(0.0, min(100.0, float(value))), 1)


class SystemAdapter(abc.ABC):
    mode = "real"

    @abc.abstractmethod
    async def hosts(self) -> list[HostStat]: ...


class UnconfiguredSystem(SystemAdapter):
    mode = "unconfigured"

    async def hosts(self) -> list[HostStat]:
        raise Unconfigured("Set SUNNY_OS_METRICS_TARGETS")


class PrometheusSystem(SystemAdapter):
    def __init__(self, targets: dict[str, str], hermes: HermesStats | None = None) -> None:
        self.targets = targets
        self.hermes = hermes
        if "local" in targets.values():
            psutil.cpu_percent()  # the first reading only starts the measurement
        self._cpu: dict[str, tuple[float, float]] = {}

    def read(self, name: str, text: str) -> HostStat:
        metrics = parse_metrics(text)
        stat = HostStat(name=name, online=True)

        def values(key: str) -> list[float]:
            return [v for _, v in metrics.get(key, []) if not math.isnan(v)]

        seconds = metrics.get("node_cpu_seconds_total", [])
        if seconds:
            total = sum(v for _, v in seconds)
            idle = sum(v for labels, v in seconds if labels.get("mode") in ("idle", "iowait"))
            before = self._cpu.get(name)
            self._cpu[name] = (total, idle)
            if before and total > before[0]:
                busy = 1 - (idle - before[1]) / (total - before[0])
                stat.cpu = round(max(0.0, min(1.0, busy)) * 100, 1)
        total_mem = values("node_memory_MemTotal_bytes")
        free_mem = values("node_memory_MemAvailable_bytes")
        if total_mem and free_mem:
            stat.ram = round((1 - free_mem[0] / total_mem[0]) * 100, 1)
        sizes = {
            lab.get("mountpoint"): v for lab, v in metrics.get("node_filesystem_size_bytes", [])
        }
        avail = {
            lab.get("mountpoint"): v for lab, v in metrics.get("node_filesystem_avail_bytes", [])
        }
        if sizes.get("/") and "/" in avail:
            stat.disk = round((1 - avail["/"] / sizes["/"]) * 100, 1)
        gpu = values("nvidia_smi_utilization_gpu_ratio")
        if gpu:
            stat.gpu = round(sum(gpu) / len(gpu) * 100, 1)
        used = values("nvidia_smi_memory_used_bytes")
        capacity = values("nvidia_smi_memory_total_bytes")
        if used and capacity and sum(capacity):
            stat.gpu_mem = round(sum(used) / sum(capacity) * 100, 1)
        heat = values("nvidia_smi_temperature_gpu")
        if heat:
            stat.gpu_temp = max(heat)
        return stat

    @staticmethod
    def this_computer(name: str) -> HostStat:
        return HostStat(
            name=name,
            online=True,
            cpu=round(psutil.cpu_percent(), 1),
            ram=round(psutil.virtual_memory().percent, 1),
            disk=round(psutil.disk_usage(Path.cwd().anchor).percent, 1),
        )

    async def from_hermes(self, name: str) -> HostStat:
        try:
            if self.hermes is None:
                raise ValueError("no Hermes")
            body = await self.hermes()
            return HostStat(
                name=name,
                online=True,
                cpu=_percent(body.get("cpu_percent")),
                ram=_percent((body.get("memory") or {}).get("percent")),
                disk=_percent((body.get("disk") or {}).get("percent")),
            )
        # Whatever goes wrong with one machine, the others are still reported.
        except Exception:
            return HostStat(name=name, online=False)

    async def hosts(self) -> list[HostStat]:
        stats: dict[str, HostStat] = {}
        async with httpx.AsyncClient(timeout=5) as client:
            # Several targets may share a name (node and GPU exporters on one host).
            for key, url in self.targets.items():
                name = key.split("/")[0]
                if url == "local":
                    found = self.this_computer(name)
                elif url == "hermes":
                    found = await self.from_hermes(name)
                else:
                    try:
                        response = await client.get(url)
                        response.raise_for_status()
                        found = self.read(name, response.text)
                    except httpx.HTTPError:
                        found = HostStat(name=name, online=False)
                current = stats.get(name)
                if current is None:
                    stats[name] = found
                else:
                    merged = {
                        k: v
                        for k, v in found.model_dump().items()
                        if v is not None and k != "online"
                    }
                    stats[name] = current.model_copy(
                        update={**merged, "online": current.online or found.online}
                    )
        return list(stats.values())


class FixtureSystem(SystemAdapter):
    mode = "fixture"

    def __init__(self, clock: Clock) -> None:
        self.clock = clock

    async def hosts(self) -> list[HostStat]:
        t = self.clock.now().timestamp() / 30

        def wave(base: float, swing: float, phase: float) -> float:
            return round(base + swing * math.sin(t + phase), 1)

        return [
            HostStat(name="TrueNAS", online=True, cpu=wave(22, 9, 0), ram=wave(61, 3, 1), disk=48),
            HostStat(name="M-700", online=True, cpu=wave(14, 8, 2), ram=wave(43, 4, 3), disk=57),
            HostStat(
                name="LLM server",
                online=True,
                cpu=wave(35, 15, 4),
                ram=wave(54, 6, 5),
                gpu=wave(55, 35, 6),
                gpu_mem=wave(72, 8, 2),
                gpu_temp=wave(63, 7, 6),
            ),
        ]
