"""deploy/sunny_update.py against a stand-in NAS: Docker and the TrueNAS API, with a fake clock."""

import copy
import importlib.util
import json
import os
import subprocess
from pathlib import Path

import pytest

PATH = Path(__file__).parents[3] / "deploy" / "sunny_update.py"
spec = importlib.util.spec_from_file_location("sunny_update", PATH)
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)

IMAGE = updater.IMAGE
OLD = {"Id": "sha256:oldid", "RepoDigests": [f"{IMAGE}@sha256:old"], "Config": {"Labels": {}}}
NEW = {
    "Id": "sha256:newid",
    "RepoDigests": [f"{IMAGE}@sha256:new"],
    "Config": {"Labels": {"org.opencontainers.image.version": "0.1.9"}},
}
COMPOSE = {
    "services": {
        "hermes": {"image": "nousresearch/hermes-agent:v0.23.3"},
        "core": {
            "image": f"{IMAGE}:latest",
            "pull_policy": "always",
            "env_file": ["/mnt/pool/apps/sunny-os/sunny-os.env"],
            "volumes": ["data:/data"],
        },
    }
}


class Nas:
    """Docker and midclt as the updater sees them."""

    def __init__(self, healthy=("sha256:oldid", "sha256:newid"), recreates=True, boot=12.0):
        self.images = {"sha256:oldid": OLD, "sha256:newid": NEW}
        self.tags = {f"{IMAGE}:latest": "sha256:oldid"}
        self.registry = "sha256:newid"
        self.compose = copy.deepcopy(COMPOSE)
        self.container = "sha256:oldid"
        self.healthy = set(healthy)
        self.recreates = recreates
        #: Seconds a new container takes to answer, from when it was created.
        self.boot = boot
        self.started = -100.0
        self.calls: list[str] = []
        self.jobs: list[dict] = []
        self.fail: set[str] = set()
        self.t = 0.0

    # Host
    def monotonic(self):
        return self.t

    def sleep(self, seconds):
        self.t += seconds

    def stamp(self):
        return f"2026-12-13T04:30:{int(self.t) % 60:02d}+00:00"

    def midclt(self, method, *params, job=False):
        return updater.Host.midclt(self, method, *params, job=job)

    def run(self, *args, check=True):
        words = list(args)
        name = " ".join(words[:2])
        self.calls.append(words[3] if words[0] == "midclt" and words[2] == "-job" else
                          words[2] if words[0] == "midclt" else name)  # fmt: skip
        out, code = self._answer(words)
        if code and check:
            raise subprocess.CalledProcessError(code, words, out, "denied")
        return subprocess.CompletedProcess(words, code, out, "")

    def _image(self, ref):
        if "@" in ref:
            digest = ref.split("@", 1)[1]
            return next(i for i in self.images.values() if f"{IMAGE}@{digest}" in i["RepoDigests"])
        return self.images[self.tags.get(ref, ref)]

    def _answer(self, words):
        if words[:2] == ["docker", "pull"]:
            if "pull" in self.fail:
                return "", 1
            self.t += 5
            self.tags[f"{IMAGE}:latest"] = self.registry
            return "", 0
        if words[:2] == ["docker", "ps"]:
            return "c1\n", 0
        if words[:3] == ["docker", "container", "inspect"]:
            return json.dumps([{"Image": self.container}]), 0
        if words[:3] == ["docker", "image", "inspect"]:
            return json.dumps([self._image(words[3])]), 0
        if words[:2] == ["docker", "exec"]:
            self.t += 0.5
            up = self.container in self.healthy and self.t - self.started >= self.boot
            return "", 0 if up else 1
        if words[:2] == ["docker", "logs"]:
            return "starting\nboom\n", 0
        method = words[3] if words[2] == "-job" else words[2]
        params = [json.loads(p) for p in words[4:]] if words[2] == "-job" else [
            json.loads(p) for p in words[3:]
        ]  # fmt: skip
        if method in self.fail:
            return "", 1
        if method == "app.config":
            return json.dumps(self.compose), 0
        if method == "app.update":
            self.t += 30
            self.compose = params[1]["custom_compose_config"]
            if self.recreates:
                self.container = self._image(self.compose["services"]["core"]["image"])["Id"]
                self.started = self.t
            return "{}", 0
        if method == "app.redeploy":
            self.t += 30
            self.container = self._image(self.compose["services"]["core"]["image"])["Id"]
            self.started = self.t
            return "{}", 0
        if method == "cronjob.query":
            return json.dumps(self.jobs), 0
        if method == "cronjob.create":
            self.jobs.append({"id": 7, **params[0]})
            return json.dumps({"id": 7}), 0
        if method == "cronjob.update":
            self.jobs[0].update(params[1])
            return "{}", 0
        raise AssertionError(words)


@pytest.fixture
def folder(tmp_path):
    (tmp_path / "hermes-data").mkdir()
    (tmp_path / "update").mkdir()
    return tmp_path / "update"


def run(nas, folder, *extra):
    return updater.main(["update", "--dir", str(folder), "--timeout", "60", *extra], host=nas)


def last(folder):
    return json.loads((folder / "last.json").read_text())


def test_nothing_newer_changes_nothing(folder):
    nas = Nas()
    nas.registry = "sha256:oldid"
    assert run(nas, folder) == 0
    assert last(folder)["status"] == "current"
    assert "app.update" not in nas.calls
    assert nas.compose == COMPOSE


def test_a_healthy_update_is_pinned_timed_and_reported(folder):
    nas = Nas()
    assert run(nas, folder) == 0
    result = last(folder)
    assert result["status"] == "updated"
    assert result["from"] == {"version": "", "digest": "sha256:old"}
    assert result["to"] == {"version": "0.1.9", "digest": "sha256:new"}
    # Pull 5 s, app.update 30 s, then the first answer once the 12 s boot is over.
    assert (result["pull_s"], result["restart_s"]) == (5, 30)
    assert 12 <= result["boot_s"] <= 15
    assert result["total_s"] == pytest.approx(5 + 30 + result["boot_s"] + 2 * 2.5, abs=0.6)
    core = nas.compose["services"]["core"]
    assert core["image"] == f"{IMAGE}:0.1.9@sha256:new"
    assert "pull_policy" not in core
    assert core["volumes"] == ["data:/data", f"{folder}:/sunny-os-update:ro"]
    assert nas.compose["services"]["hermes"] == COMPOSE["services"]["hermes"]
    # Sunny's copy and the history say the same.
    copy_for_sunny = folder.parent / "hermes-data" / "sunny-os-update.json"
    assert json.loads(copy_for_sunny.read_text()) == result
    assert json.loads((folder / "history.jsonl").read_text().splitlines()[-1]) == result


def test_an_unhealthy_version_is_reverted_and_never_tried_again(folder):
    nas = Nas(healthy={"sha256:oldid"})
    assert run(nas, folder) == 1
    result = last(folder)
    assert result["status"] == "reverted"
    assert result["error"] == "not healthy within 60 s"
    assert result["log_tail"] == ["starting", "boom"]
    assert Path(result["log_file"]).read_text() == "starting\nboom\n"
    assert nas.compose["services"]["core"]["image"] == f"{IMAGE}@sha256:old"
    assert nas.container == "sha256:oldid"
    assert (folder / "bad.txt").read_text().split() == ["sha256:new"]

    updates = nas.calls.count("app.update")
    assert run(nas, folder) == 0
    assert last(folder)["status"] == "skipped"
    assert nas.calls.count("app.update") == updates


def test_a_failed_revert_says_so(folder):
    nas = Nas(healthy=set())
    assert run(nas, folder) == 2
    assert last(folder)["status"] == "revert_failed"


def test_a_failed_deploy_still_goes_back(folder):
    nas = Nas()
    real = nas._answer
    first = []

    def once(words):
        if "app.update" in words and not first:
            first.append(words)
            return "", 1
        return real(words)

    nas._answer = once
    assert run(nas, folder) == 1
    result = last(folder)
    assert result["status"] == "reverted"
    assert "app.update failed: denied" in result["error"]


def test_redeploys_when_the_update_left_the_old_container(folder):
    nas = Nas(recreates=False)
    assert run(nas, folder) == 0
    assert "app.redeploy" in nas.calls
    assert last(folder)["status"] == "updated"


def test_a_refused_pull_is_reported_and_nothing_restarts(folder):
    nas = Nas()
    nas.fail.add("pull")
    assert run(nas, folder) == 2
    result = last(folder)
    assert result["status"] == "error"
    assert result["error"].startswith("docker pull -q")
    assert "app.update" not in nas.calls


def test_sunnys_copy_replaces_a_link_instead_of_following_it(folder, tmp_path):
    outside = tmp_path / "outside.txt"
    outside.write_text("keep")
    try:
        os.symlink(outside, folder.parent / "hermes-data" / "sunny-os-update.json")
    except OSError:
        pytest.skip("this system does not allow symbolic links")
    assert run(Nas(), folder) == 0
    assert outside.read_text() == "keep"
    assert not (folder.parent / "hermes-data" / "sunny-os-update.json").is_symlink()


def test_install_adds_a_cron_job_that_runs_only_when_started(tmp_path):
    nas = Nas()
    target = tmp_path / "update"
    assert updater.main(["install", "--dir", str(target)], host=nas) == 0
    assert (target / "sunny_update.py").read_text() == PATH.read_text()
    assert nas.jobs == [
        {
            "id": 7,
            "description": "Sunny OS update",
            "user": "root",
            "enabled": False,
            "command": f"python3 {target / 'sunny_update.py'}",
        }
    ]
    # Installing again with a schedule keeps the job and turns it on.
    again = ["install", "--dir", str(target), "--schedule", "30 4 * * *"]
    assert updater.main(again, host=nas) == 0
    assert len(nas.jobs) == 1
    assert nas.jobs[0]["enabled"] is True
    assert nas.jobs[0]["schedule"] == {
        "minute": "30",
        "hour": "4",
        "dom": "*",
        "month": "*",
        "dow": "*",
    }


def test_install_finds_the_folder_beside_the_app_settings(monkeypatch, tmp_path):
    nas = Nas()
    nas.compose["services"]["core"]["env_file"] = [str(tmp_path / "apps" / "sunny-os.env")]
    assert updater.main(["install"], host=nas) == 0
    assert (tmp_path / "apps" / "update" / "sunny_update.py").is_file()
