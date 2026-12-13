import json
from datetime import timedelta

from sunny_os_core.server_updates import UpdateNotices, load


def result(status="updated", started="2026-12-13T04:30:00+00:00", **extra):
    return {
        "started_at": started,
        "finished_at": started.replace("04:30:00", "04:31:05"),
        "status": status,
        "from": {"version": "0.1.8", "digest": "sha256:old"},
        "to": {"version": "0.1.9", "digest": "sha256:new"},
        "pull_s": 5.2,
        "restart_s": 31.0,
        "boot_s": 22.4,
        "total_s": 65.0,
        **extra,
    }


def write(folder, last, *history):
    (folder / "last.json").write_text(json.dumps(last))
    lines = [json.dumps(r) for r in history]
    (folder / "history.jsonl").write_text("\n".join([*lines, "not json"]) + "\n")


def deliveries(core):
    rows = core.db.all("SELECT tier, body FROM deliveries ORDER BY id")
    return [(row["tier"], row["body"]) for row in rows]


def check(core, folder):
    notices = UpdateNotices(folder, core.db, core.clock, core.notifier)
    finished = result()["finished_at"]
    notices.check(core.clock.now().fromisoformat(finished) + timedelta(minutes=1))
    return deliveries(core)


def test_nothing_set_up_reads_as_not_configured(tmp_path):
    assert load(None).configured is False
    assert load(tmp_path).configured is False


def test_reads_the_last_run_and_history_newest_first(tmp_path):
    older = result("current", "2026-12-12T04:30:00+00:00")
    write(tmp_path, result(), older, result())
    updates = load(tmp_path)
    assert updates.configured
    assert updates.last.status == "updated"
    assert (updates.last.from_version, updates.last.to_version) == ("0.1.8", "0.1.9")
    assert (updates.last.restart_s, updates.last.boot_s, updates.last.total_s) == (31, 22.4, 65)
    assert [run.status for run in updates.history] == ["updated", "current"]


def test_a_version_without_a_label_shows_its_digest(tmp_path):
    write(tmp_path, result(to={"version": "", "digest": "sha256:0123456789abcdef"}))
    assert load(tmp_path).last.to_version == "0123456789ab"


def test_each_finished_update_is_announced_once(core, tmp_path):
    write(tmp_path, result())
    assert check(core, tmp_path) == [("info", "Server updated to 0.1.9 in 65 s.")]
    assert check(core, tmp_path) == [("info", "Server updated to 0.1.9 in 65 s.")]


def test_a_revert_is_important(core, tmp_path):
    write(tmp_path, result("reverted", error="not healthy within 300 s"))
    assert check(core, tmp_path) == [
        ("important", "Server update to 0.1.9 failed (not healthy within 300 s). Back on 0.1.8.")
    ]


def test_quiet_and_unfinished_runs_say_nothing(core, tmp_path):
    for status in ("current", "skipped"):
        write(tmp_path, result(status))
        assert check(core, tmp_path) == []
    running = result("running")
    del running["finished_at"]
    write(tmp_path, running)
    assert check(core, tmp_path) == []


def test_an_old_result_is_not_announced(core, tmp_path):
    write(tmp_path, result())
    notices = UpdateNotices(tmp_path, core.db, core.clock, core.notifier)
    notices.check(core.clock.now().fromisoformat(result()["finished_at"]) + timedelta(hours=3))
    assert deliveries(core) == []


def test_the_page_reads_it(client, core, tmp_path):
    write(tmp_path, result())
    core.settings.update_dir = tmp_path
    assert client.get("/api/updates").status_code == 401
    assert client.post("/api/auth/fixture-login", json={"profile": "web"}).status_code == 200
    body = client.get("/api/updates").json()
    assert body["configured"] is True
    assert body["last"]["to_version"] == "0.1.9"
