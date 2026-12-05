import importlib.util
from pathlib import Path

import pytest

PATH = Path(__file__).parents[3] / "deploy" / "pi-update.py"
spec = importlib.util.spec_from_file_location("pi_update", PATH)
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)

LISTED = "Listing...\nchromium/stable 130 arm64 [upgradable from: 129]\ncage/stable 2 arm64\n"


def drive(monkeypatch, task, run=None):
    ran, sent = [], []

    def command(words):
        ran.append(words)
        if run:
            run(words)
        return LISTED if words[:2] == ["apt", "list"] else ""

    def call(address, key, path, body=None):
        if body is None:
            return task
        sent.append(body)
        return {}

    monkeypatch.setattr(updater, "settings", lambda: ("https://core.test", "sos_k"))
    monkeypatch.setattr(updater, "call", call)
    monkeypatch.setattr(updater, "run", command)
    assert updater.main() == 0
    return ran, sent


@pytest.mark.parametrize("action", [None, "reboot", "install; rm -rf /"])
def test_anything_but_check_or_install_runs_nothing(monkeypatch, action):
    assert drive(monkeypatch, {"request_id": "1", "action": action}) == ([], [])


def test_check_installs_nothing(monkeypatch):
    ran, [report] = drive(monkeypatch, {"request_id": "1", "action": "check"})
    assert not any("upgrade" in words for words in ran)
    assert report["packages"] == ["chromium", "cage"] and report["ok"]


def test_install_upgrades_and_restarts_the_screen(monkeypatch):
    ran, [report] = drive(monkeypatch, {"request_id": "1", "action": "install"})
    assert any(words[-1] == "upgrade" for words in ran)
    assert ran[-1] == ["systemctl", "restart", "sunny-os-kiosk.service"]
    assert report["message"].startswith("installed")


def test_a_failure_is_reported(monkeypatch):
    def fail(words):
        raise RuntimeError("E: no network")

    _, [report] = drive(monkeypatch, {"request_id": "1", "action": "check"}, fail)
    assert report == {"request_id": "1", "ok": False, "message": "E: no network"}


def test_only_https_and_no_redirects(tmp_path):
    path = tmp_path / "updater.env"
    path.write_text("SUNNY_OS_URL=http://core.test\nSUNNY_OS_UPDATE_KEY=sos_k\n")
    with pytest.raises(ValueError):
        updater.settings(str(path))
    assert updater._NoRedirects().redirect_request() is None
