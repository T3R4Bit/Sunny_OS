#!/usr/bin/env python3
"""Updates Sunny OS core on TrueNAS, times it, and goes back to the previous image when the new one
is not healthy in time.

Run as root on the NAS. Standard library only, for the NAS's own Python.

    python3 sunny_update.py            update now: what the cron job, and Sunny through it, runs
    python3 sunny_update.py status     print the last run
    curl -fsSL <SOURCE> | python3 - install [--schedule "30 4 * * *"]

Each update pins core to the exact image it installs (`...:<version>@sha256:...`) in the app's
compose file, so a revert sticks whatever TrueNAS pulls later. Results go to `last.json` and
`history.jsonl` beside this file. Core reads them through a read-only mount this adds, and a copy
goes to Hermes's data folder, where Sunny reads it.
"""

from __future__ import annotations

import argparse
import copy
import json
import os
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

try:
    import fcntl
except ImportError:  # Windows, where only the tests run
    fcntl = None  # type: ignore[assignment]

IMAGE = "ghcr.io/t3r4bit/sunny-os-core"
SOURCE = "https://raw.githubusercontent.com/T3R4Bit/Sunny_OS/main/deploy/sunny_update.py"
JOB = "Sunny OS update"
#: Where core finds this folder.
MOUNT = "/sunny-os-update"
#: The copy Sunny reads, at the top of Hermes's data folder (`/opt/data` inside Hermes).
HERMES_COPY = "sunny-os-update.json"
HEALTH = "import urllib.request as u; u.urlopen('http://127.0.0.1:8787/api/health', timeout=4)"
#: Healthy answers in a row before a version counts as up, two seconds apart.
CHECKS = 3
GAP = 2.0
HISTORY = 200


class Failed(Exception):
    pass


class Host:
    """Every command this runs, in one place, so the tests can stand in for the NAS."""

    def run(self, *args: str, check: bool = True) -> subprocess.CompletedProcess[str]:
        # Only the fixed docker and midclt commands below, never text from outside.
        return subprocess.run(args, capture_output=True, text=True, check=check, timeout=1800)  # noqa: S603

    def midclt(self, method: str, *params: object, job: bool = False) -> object:
        words = ["midclt", "call", *(["-job"] if job else []), method]
        out = self.run(*words, *(json.dumps(p) for p in params)).stdout.strip()
        for text in (out, out.rsplit("\n", 1)[-1]):
            try:
                return json.loads(text)
            except ValueError:
                pass
        return None

    def monotonic(self) -> float:
        return time.monotonic()

    def sleep(self, seconds: float) -> None:
        time.sleep(seconds)

    def stamp(self) -> str:
        return datetime.now(UTC).isoformat(timespec="seconds")


def describe(error: BaseException) -> str:
    if isinstance(error, subprocess.CalledProcessError):
        said = (error.stderr or error.stdout or "").strip().splitlines()
        words = " ".join(w for w in error.cmd[:4] if not w.startswith(("{", "[", '"')))
        return f"{words} failed: " + (said[-1][:300] if said else f"exit {error.returncode}")
    return str(error)[:300] or type(error).__name__


# Docker


def core_container(host: Host, app: str) -> str:
    """The app's core container, running or not; TrueNAS names the project `ix-<app>`."""
    found = host.run(
        "docker", "ps", "-a", "-q",
        "--filter", f"label=com.docker.compose.project=ix-{app}",
        "--filter", "label=com.docker.compose.service=core",
    ).stdout.split()  # fmt: skip
    return found[0] if found else ""


def container_image(host: Host, container: str) -> str:
    data = json.loads(host.run("docker", "container", "inspect", container).stdout)
    return data[0]["Image"]


def image_facts(host: Host, ref: str) -> tuple[str, str, str]:
    """A local image's id, its digest on the registry, and the version it was built as."""
    data = json.loads(host.run("docker", "image", "inspect", ref).stdout)[0]
    digests = [d.split("@", 1)[1] for d in data.get("RepoDigests") or [] if d.startswith(IMAGE)]
    labels = (data.get("Config") or {}).get("Labels") or {}
    return (
        data["Id"],
        digests[0] if digests else "",
        labels.get("org.opencontainers.image.version", ""),
    )


def healthy(host: Host, container: str) -> bool:
    return (
        host.run("docker", "exec", container, "python", "-c", HEALTH, check=False).returncode == 0
    )


def wait_healthy(host: Host, app: str, image_id: str, timeout: float) -> float | None:
    """Seconds until core runs `image_id` and answers CHECKS times running; None at the timeout."""
    start = host.monotonic()
    good, first = 0, 0.0
    while host.monotonic() - start < timeout:
        container = core_container(host, app)
        if container and container_image(host, container) == image_id and healthy(host, container):
            good += 1
            first = first if good > 1 else host.monotonic() - start
            if good >= CHECKS:
                return round(first, 1)
        else:
            good = 0
        host.sleep(GAP)
    return None


# The app


def reference(version: str, digest: str) -> str:
    return f"{IMAGE}:{version}@{digest}" if version else f"{IMAGE}@{digest}"


def pinned(compose: dict, image: str, folder: Path) -> dict:
    """The compose file with core on exactly `image`, and this folder mounted for core to read."""
    out = copy.deepcopy(compose)
    core = out["services"]["core"]
    core["image"] = image
    # The image is already here, so starting it never waits on the registry.
    core.pop("pull_policy", None)
    mount = f"{folder}:{MOUNT}:ro"
    volumes = core.setdefault("volumes", [])
    if mount not in volumes:
        volumes.append(mount)
    return out


def deploy(host: Host, app: str, compose: dict, image_id: str) -> float:
    """Saves the compose file, makes sure core was recreated on `image_id`; returns seconds."""
    start = host.monotonic()
    host.midclt("app.update", app, {"custom_compose_config": compose}, job=True)
    container = core_container(host, app)
    if not container or container_image(host, container) != image_id:
        host.midclt("app.redeploy", app, job=True)
    return round(host.monotonic() - start, 1)


# Results


def write_atomic(path: Path, text: str, mode: int = 0o644) -> None:
    """Never follows a link at `path`: the new file replaces whatever entry is there."""
    handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=".", suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.write(text)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    except BaseException:
        Path(temporary).unlink(missing_ok=True)
        raise


def publish(folder: Path, hermes: Path | None, result: dict) -> None:
    text = json.dumps(result, indent=2) + "\n"
    write_atomic(folder / "last.json", text)
    if hermes:
        try:
            write_atomic(hermes / HERMES_COPY, text)
        except OSError as error:
            print(f"Sunny's copy not written: {error}", file=sys.stderr)


def remember(folder: Path, result: dict) -> None:
    path = folder / "history.jsonl"
    lines = path.read_text(encoding="utf-8").splitlines() if path.exists() else []
    lines = [*lines, json.dumps(result)][-HISTORY:]
    write_atomic(path, "\n".join(lines) + "\n")


def bad_digests(folder: Path) -> set[str]:
    path = folder / "bad.txt"
    return set(path.read_text(encoding="utf-8").split()) if path.exists() else set()


def keep_log(host: Host, app: str, folder: Path, name: str) -> tuple[str, list[str]]:
    """Saves what the failed core printed; returns the file and its last lines."""
    container = core_container(host, app)
    if not container:
        return "", []
    said = host.run("docker", "logs", "--tail", "300", container, check=False)
    text = (said.stdout or "") + (said.stderr or "")
    path = folder / f"failed-{name}.log"
    write_atomic(path, text, 0o600)
    return str(path), text.splitlines()[-40:]


def summary(result: dict) -> str:
    old = result.get("from", {}).get("version") or "the previous version"
    new = result.get("to", {}).get("version") or "the new image"
    status = result["status"]
    if status == "updated":
        return (
            f"Sunny OS updated from {old} to {new}: restart {result['restart_s']} s, healthy "
            f"after {result['boot_s']} s, {result['total_s']} s in all."
        )
    if status == "reverted":
        return f"Sunny OS {new} failed ({result.get('error')}); back on {old}."
    if status == "revert_failed":
        return f"Sunny OS {new} failed ({result.get('error')}), and going back to {old} failed too."
    if status == "current":
        return f"Sunny OS is up to date ({old})."
    if status == "skipped":
        return f"Sunny OS {new} failed before; waiting for a newer version."
    return f"Sunny OS update stopped: {result.get('error')}"


# Commands


def update(host: Host, app: str, folder: Path, hermes: Path | None, timeout: float) -> int:
    lock = open(folder / ".lock", "w")  # noqa: SIM115 - held until the process ends
    try:
        if fcntl:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        print("An update is already running.")
        return 0
    result: dict = {"started_at": host.stamp(), "status": "running", "app": app}
    publish(folder, hermes, result)
    began = host.monotonic()
    try:
        code = _update(host, app, folder, timeout, result)
    except Exception as error:
        result.update(status="error", error=describe(error))
        code = 2
    result.update(finished_at=host.stamp(), total_s=round(host.monotonic() - began, 1))
    publish(folder, hermes, result)
    remember(folder, result)
    print(summary(result))
    return code


def _update(host: Host, app: str, folder: Path, timeout: float, result: dict) -> int:
    compose = host.midclt("app.config", app)
    if not isinstance(compose, dict) or "core" not in (compose.get("services") or {}):
        raise Failed(f"the app {app} has no core service")
    container = core_container(host, app)
    old_id = container_image(host, container) if container else ""
    _, old_digest, old_version = image_facts(host, old_id) if old_id else ("", "", "")
    result["from"] = {"version": old_version, "digest": old_digest}

    start = host.monotonic()
    host.run("docker", "pull", "-q", f"{IMAGE}:latest")
    new_id, new_digest, new_version = image_facts(host, f"{IMAGE}:latest")
    result["pull_s"] = round(host.monotonic() - start, 1)
    result["to"] = {"version": new_version, "digest": new_digest}
    if new_id == old_id:
        result["status"] = "current"
        return 0
    if not new_digest:
        raise Failed("the pulled image has no registry digest")
    if new_digest in bad_digests(folder):
        result["status"] = "skipped"
        return 0

    boot = None
    try:
        new = pinned(compose, reference(new_version, new_digest), folder)
        result["restart_s"] = deploy(host, app, new, new_id)
        boot = wait_healthy(host, app, new_id, timeout)
    except subprocess.CalledProcessError as error:
        result["error"] = describe(error)
    if boot is not None:
        result.update(status="updated", boot_s=boot)
        return 0

    # Not healthy in time: keep what it printed, never try this image again, and go back.
    result.setdefault("error", f"not healthy within {int(timeout)} s")
    name = new_version or new_digest.removeprefix("sha256:")[:12]
    result["log_file"], result["log_tail"] = keep_log(host, app, folder, name)
    with open(folder / "bad.txt", "a", encoding="utf-8") as out:
        out.write(new_digest + "\n")
    start = host.monotonic()
    back_up = None
    try:
        old = pinned(compose, reference(old_version, old_digest), folder) if old_digest else compose
        deploy(host, app, old, old_id)
        back_up = wait_healthy(host, app, old_id, timeout) if old_id else None
    except subprocess.CalledProcessError as error:
        result["revert_error"] = describe(error)
    result["revert_s"] = round(host.monotonic() - start, 1)
    result["status"] = "reverted" if back_up is not None else "revert_failed"
    return 1 if back_up is not None else 2


def install(host: Host, app: str, folder: Path | None, schedule: str | None) -> int:
    """Puts this file beside the app's settings and adds the cron job that runs it."""
    if folder is None:
        compose = host.midclt("app.config", app)
        env = compose["services"]["core"].get("env_file") if isinstance(compose, dict) else None
        first = (env if isinstance(env, list) else [env])[0] if env else None
        first = first.get("path") if isinstance(first, dict) else first
        if not first:
            raise Failed("the core service has no env_file to put this beside; pass --dir")
        folder = Path(first).parent / "update"
    folder.mkdir(mode=0o755, parents=True, exist_ok=True)
    here = Path(__file__) if Path(__file__).is_file() else None
    if here:
        text = here.read_text(encoding="utf-8")
    else:
        with urllib.request.urlopen(SOURCE, timeout=30) as reply:
            text = reply.read().decode("utf-8")
    write_atomic(folder / "sunny_update.py", text)

    fields: dict = {"command": f"python3 {folder / 'sunny_update.py'}"}
    if schedule:
        minute, hour, dom, month, dow = schedule.split()
        fields["schedule"] = {
            "minute": minute,
            "hour": hour,
            "dom": dom,
            "month": month,
            "dow": dow,
        }
        fields["enabled"] = True
    jobs = host.midclt("cronjob.query", [["description", "=", JOB]])
    if isinstance(jobs, list) and jobs:
        job_id = jobs[0]["id"]
        host.midclt("cronjob.update", job_id, fields)
    else:
        fields = {"description": JOB, "user": "root", "enabled": False, **fields}
        job_id = (host.midclt("cronjob.create", fields) or {}).get("id")
    print(f"Installed {folder / 'sunny_update.py'}; cron job {JOB!r} is number {job_id}.")
    print("Runs " + (f"on {schedule!r}." if schedule else "when started (Sunny, or Run Now)."))
    return 0


def main(argv: list[str] | None = None, host: Host | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument(
        "action", nargs="?", default="update", choices=["update", "status", "install"]
    )
    parser.add_argument("--app", default="sunny-os", help="the TrueNAS app (default sunny-os)")
    parser.add_argument("--timeout", type=float, default=300, help="seconds to become healthy")
    parser.add_argument("--dir", type=Path, help="where results go (default: beside this file)")
    parser.add_argument("--schedule", help='for install: cron times, for example "30 4 * * *"')
    args = parser.parse_args(argv)
    host = host or Host()
    try:
        if args.action == "install":
            return install(host, args.app, args.dir, args.schedule)
        folder = args.dir or Path(__file__).resolve().parent
        if args.action == "status":
            last = folder / "last.json"
            print(last.read_text(encoding="utf-8") if last.exists() else "No update has run.")
            return 0
        hermes = folder.parent / "hermes-data"
        return update(host, args.app, folder, hermes if hermes.is_dir() else None, args.timeout)
    except (Failed, subprocess.CalledProcessError, OSError) as error:
        print(describe(error), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
