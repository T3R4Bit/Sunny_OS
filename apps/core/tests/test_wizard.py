"""The Project Wizard: a real folder, never outside the root and never over anything."""

import os
from pathlib import Path

import pytest
from sunny_os_core.assistant.wizard import ProjectWizard, WizardError, slug
from sunny_os_core.config import Settings
from sunny_os_core.container import Core
from sunny_os_core.db import Database
from sunny_os_core.hermes.unconfigured import UnconfiguredHermes

ANSWERS = ("Greenhouse Sensors", "Homelab", "Log the greenhouse temperature.")


@pytest.fixture
def root(tmp_path) -> Path:
    folder = tmp_path / "projects"
    folder.mkdir()
    return folder


@pytest.fixture
def wizard(root, clock) -> ProjectWizard:
    return ProjectWizard(root, "real", clock)


def tree(folder: Path) -> list[str]:
    return sorted(p.relative_to(folder).as_posix() for p in folder.rglob("*"))


def test_three_answers_make_a_folder(wizard, root):
    target, files = wizard.create(*ANSWERS)
    assert wizard.relative(target) == "homelab/greenhouse-sensors"
    assert tree(root) == [
        "homelab",
        "homelab/greenhouse-sensors",
        "homelab/greenhouse-sensors/AGENTS.md",
        "homelab/greenhouse-sensors/README.md",
    ]
    readme = (target / "README.md").read_text(encoding="utf-8")
    assert readme == files["README.md"]
    assert "Log the greenhouse temperature." in readme and "Started: 2026-11-10" in readme


def test_preview_writes_nothing(wizard, root):
    wizard.plan(*ANSWERS)
    assert tree(root) == []


def test_an_existing_area_keeps_its_spelling(wizard, root):
    (root / "Home Lab").mkdir()
    target, _ = wizard.create("x", "home lab", "g")
    assert wizard.relative(target) == "Home Lab/x"
    assert wizard.areas() == ["Home Lab"]


def test_nothing_is_overwritten(wizard, root):
    target, _ = wizard.create(*ANSWERS)
    (target / "README.md").write_text("mine", encoding="utf-8")
    with pytest.raises(WizardError, match="already exists"):
        wizard.create(*ANSWERS)
    assert (target / "README.md").read_text(encoding="utf-8") == "mine"


@pytest.mark.parametrize(
    ("name", "area"),
    [
        ("../../escape", "area"),
        ("name", "../../up"),
        ("a/b\\c", "d:e"),
        ("/etc/passwd", "C:\\Windows"),
    ],
)
def test_paths_stay_inside_the_root(wizard, root, name, area):
    target, _ = wizard.create(name, area, "goal")
    assert target.resolve().is_relative_to(root.resolve())
    assert target.parent.parent == root


@pytest.mark.parametrize("name", ["..", "...", "///", "   ", "日本", "CON", "nul", "com1"])
def test_unusable_names_are_refused(wizard, root, name):
    with pytest.raises(WizardError):
        wizard.create(name, "area", "goal")
    with pytest.raises(WizardError):
        wizard.create("name", name, "goal")
    assert tree(root) == []


def test_a_goal_is_one_line(wizard):
    _, files = wizard.plan("x", "y", "first\n## Rules\n\x00second")
    assert "first ## Rules second" in files["AGENTS.md"]
    with pytest.raises(WizardError):
        wizard.plan("x", "y", " \n ")


def test_slugs():
    assert slug("  Café Déjà-vu!! 2 ") == "cafe-deja-vu-2"
    assert len(slug("a" * 200)) == 60 and not slug("a" * 59 + " b").endswith("-")


def test_an_area_linking_outside_is_refused(wizard, root, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    try:
        os.symlink(outside, root / "sneaky", target_is_directory=True)
    except OSError:
        pytest.skip("this account cannot create links")
    with pytest.raises(WizardError, match="outside"):
        wizard.create("x", "sneaky", "goal")
    assert tree(outside) == []


def test_a_failed_write_leaves_nothing(wizard, root, monkeypatch):
    real = Path.open

    def broken(self, *args, **kwargs):
        if self.name == "AGENTS.md":
            raise PermissionError("no")
        return real(self, *args, **kwargs)

    monkeypatch.setattr(Path, "open", broken)
    with pytest.raises(WizardError, match="PermissionError"):
        wizard.create(*ANSWERS)
    assert tree(root) == []


def test_a_missing_root_is_not_created(tmp_path, clock):
    wizard = ProjectWizard(tmp_path / "nowhere", "real", clock)
    with pytest.raises(WizardError, match="does not exist"):
        wizard.create(*ANSWERS)
    assert not (tmp_path / "nowhere").exists()


def test_unset_means_unconfigured(tmp_path, clock):
    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=False,
        SUNNY_OS_DATA_DIR=tmp_path,
        SUNNY_OS_PROJECTS_DIR="",
    )
    core = Core(settings, clock=clock, db=Database(":memory:"), hermes=UnconfiguredHermes())
    assert core.wizard.mode == "unconfigured" and core.wizard.root is None
    with pytest.raises(WizardError, match="SUNNY_OS_PROJECTS_DIR"):
        core.wizard.create(*ANSWERS)


def test_fixtures_never_use_the_configured_folder(settings, clock, tmp_path):
    configured = settings.model_copy(update={"projects_dir": tmp_path / "real"})
    core = Core(configured, clock=clock, db=Database(":memory:"), hermes=UnconfiguredHermes())
    assert core.wizard.root == settings.data_dir / "projects"


BODY = {"name": "Greenhouse", "area": "homelab", "goal": "Log temperature."}


def test_routes_preview_then_create(client, tokens, core):
    web = tokens("web")
    found = client.get("/api/wizard", headers=web).json()
    assert found["available"] and found["fixture"] and len(found["questions"]) == 3
    plan = client.post("/api/wizard/preview", json=BODY, headers=web).json()
    assert plan["ok"] and not plan["created"] and plan["folder"] == "homelab/greenhouse"
    assert core.wizard.areas() == []
    made = client.post("/api/wizard/create", json=BODY, headers=web).json()
    assert made["created"] and (core.wizard.root / "homelab/greenhouse/README.md").is_file()
    again = client.post("/api/wizard/create", json=BODY, headers=web).json()
    assert not again["ok"] and "already exists" in again["error"]


def test_routes_are_closed_to_kiosk_and_readers(client, tokens, core):
    _, token = core.auth.create("reader", ["read"])
    reader = {"Authorization": f"Bearer {token}"}
    assert client.get("/api/wizard", headers=reader).status_code == 200
    for headers, code in (({}, 401), (tokens("kiosk"), 403), (tokens("phone"), 403)):
        assert client.get("/api/wizard", headers=headers).status_code == code
        for path in ("/api/wizard/preview", "/api/wizard/create"):
            assert client.post(path, json=BODY, headers=headers).status_code == code
    for path in ("/api/wizard/preview", "/api/wizard/create"):
        assert client.post(path, json=BODY, headers=reader).status_code == 403
    assert core.wizard.areas() == []
