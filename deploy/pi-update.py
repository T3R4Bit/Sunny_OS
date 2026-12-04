#!/usr/bin/env python3
"""The updater on the Pi. A timer runs it; it asks core whether an update is wanted.

It only ever connects out, over HTTPS. Core can name one of two things, "check" or "install", and
what they do is written here. Nothing core sends becomes part of a command.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import urllib.request

SETTINGS = "/etc/sunny-os/updater.env"
APT = [
    "apt-get",
    "-q",
    "-y",
    "-o",
    "Dpkg::Options::=--force-confdef",
    "-o",
    "Dpkg::Options::=--force-confold",
    "-o",
    "DPkg::Lock::Timeout=300",
]


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    """A redirect could carry the key elsewhere."""

    def redirect_request(self, *args, **kwargs):
        return None


def settings(path: str = SETTINGS) -> tuple[str, str]:
    found = {}
    with open(path, encoding="utf-8") as lines:
        for line in lines:
            name, mark, value = line.strip().partition("=")
            if mark:
                found[name] = value
    address, key = found["SUNNY_OS_URL"].rstrip("/"), found["SUNNY_OS_UPDATE_KEY"]
    if not address.startswith("https://"):
        raise ValueError("SUNNY_OS_URL must start with https://")
    return address, key


def call(address: str, key: str, path: str, body: dict | None = None) -> dict:
    request = urllib.request.Request(  # noqa: S310 - settings() allows https only
        address + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
    )
    opener = urllib.request.build_opener(_NoRedirects)
    with opener.open(request, timeout=30) as reply:
        return json.loads(reply.read(100_000))


def run(command: list[str]) -> str:
    environment = {**os.environ, "DEBIAN_FRONTEND": "noninteractive", "LC_ALL": "C"}
    done = subprocess.run(  # noqa: S603 - every command is written in this file
        command, capture_output=True, text=True, env=environment, timeout=3600
    )
    if done.returncode != 0:
        said = (done.stderr or done.stdout).strip().splitlines()
        raise RuntimeError(said[-1] if said else f"{command[0]} failed")
    return done.stdout


def waiting() -> list[str]:
    """Packages with a newer version, as apt lists them: ``name/suite version ...``."""
    listed = run(["apt", "list", "--upgradable"])
    return [line.split("/", 1)[0] for line in listed.splitlines() if "/" in line]


def carry_out(action: str) -> tuple[list[str], str]:
    run([*APT, "update"])
    if action == "install":
        run([*APT, "upgrade"])
    left = waiting()
    if action == "check":
        return left, f"{len(left)} to install" if left else "up to date"
    run(["systemctl", "restart", "sunny-os-kiosk.service"])
    return left, "installed" + (f"; {len(left)} held back" if left else "")


def main() -> int:
    address, key = settings()
    task = call(address, key, "/api/pi/task")
    action = task.get("action")
    if action not in ("check", "install"):
        return 0
    report = {"request_id": str(task.get("request_id")), "ok": True}
    try:
        left, message = carry_out(action)
        report |= {"waiting": len(left), "packages": [name[:100] for name in left[:50]]}
    except (OSError, RuntimeError, subprocess.TimeoutExpired) as error:
        report["ok"], message = False, str(error)
    report["message"] = message[:300]
    call(address, key, "/api/pi/report", report)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError) as error:
        # Core being away is normal; the next run tries again. The key is never printed.
        print(f"sunny-os updater: {type(error).__name__}: {error}", file=sys.stderr)
        sys.exit(1)
