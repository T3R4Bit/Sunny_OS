"""The Project Wizard: three answers become a folder at ``<root>/<area>/<project>``.

The files are shown before anything is written. Nothing that exists is ever changed: a project
folder is made new or not at all, and an existing area folder only gains that one folder.
"""

from __future__ import annotations

import contextlib
import os
import re
import unicodedata
from pathlib import Path

from ..clock import Clock

NAME_LIMIT = 80
GOAL_LIMIT = 300
SLUG_LIMIT = 60
QUESTIONS: tuple[tuple[str, str], ...] = (
    ("name", "What is the project called?"),
    ("area", "Which area does it belong in?"),
    ("goal", "What is it for?"),
)
#: Names Windows will not accept as a folder, whatever follows a dot.
RESERVED = frozenset(
    ["con", "prn", "aux", "nul"] + [f"{kind}{n}" for kind in ("com", "lpt") for n in range(10)]
)


class WizardError(Exception):
    """The message is shown to the owner."""


def slug(text: str) -> str:
    """Lower-case letters, digits and hyphens only, so it can never leave its folder."""
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")[:SLUG_LIMIT].rstrip("-")


def one_line(text: str) -> str:
    kept = "".join(c if c.isprintable() else " " for c in text)
    return " ".join(kept.split())


class ProjectWizard:
    def __init__(self, root: Path | None, mode: str, clock: Clock) -> None:
        """``mode`` is "real", "fixture" or "unconfigured". A real root is never created here."""
        self.root = root
        self.mode = mode
        self.clock = clock

    def _ready(self) -> Path:
        if self.root is None:
            raise WizardError("Set SUNNY_OS_PROJECTS_DIR to the folder that holds your projects.")
        if self.mode == "fixture":
            self.root.mkdir(parents=True, exist_ok=True)
        if not self.root.is_dir():
            raise WizardError("The projects folder does not exist.")
        return self.root

    def check(self) -> None:
        root = self._ready()
        if not os.access(root, os.W_OK):
            raise WizardError("The projects folder cannot be written.")

    def areas(self) -> list[str]:
        try:
            root = self._ready()
            return sorted(
                (p.name for p in root.iterdir() if p.is_dir() and not p.name.startswith(".")),
                key=str.lower,
            )
        except (WizardError, OSError):
            return []

    def _folder_name(self, text: str, what: str) -> str:
        found = slug(text)
        if not found:
            raise WizardError(f"The {what} needs at least one letter or digit (a to z, 0 to 9).")
        if found in RESERVED:
            raise WizardError(f'"{found}" cannot be used as a folder name.')
        return found

    def plan(self, name: str, area: str, goal: str) -> tuple[Path, dict[str, str]]:
        """The folder to be made and its files. Writes nothing in a real root."""
        root = self._ready()
        name, area, goal = one_line(name), one_line(area), one_line(goal)
        if len(name) > NAME_LIMIT or len(goal) > GOAL_LIMIT:
            raise WizardError("That answer is too long.")
        if not goal:
            raise WizardError("Say what the project is for.")
        project = self._folder_name(name, "name")
        # An area that exists is used as it is spelled; only a new one is renamed.
        existing = next((a for a in self.areas() if a.lower() == area.lower()), None)
        area_name = existing or self._folder_name(area, "area")
        parent = root / area_name
        if parent.exists() and not parent.is_dir():
            raise WizardError(f'"{area_name}" is a file, not a folder.')
        # A link inside the root must not carry the project somewhere else.
        if not parent.resolve().is_relative_to(root.resolve()):
            raise WizardError(f'The area "{area_name}" points outside the projects folder.')
        target = parent / project
        if target.exists() or target.is_symlink():
            raise WizardError(f"{area_name}/{project} already exists.")
        today = self.clock.now().date().isoformat()
        files = {
            "README.md": f"# {name}\n\n{goal}\n\n- Area: {area_name}\n- Started: {today}\n",
            "AGENTS.md": (
                f"# {name}: working in this folder\n\n## Goal\n\n{goal}\n\n"
                "## State\n\nNew. Nothing is built yet.\n"
            ),
        }
        return target, files

    def create(self, name: str, area: str, goal: str) -> tuple[Path, dict[str, str]]:
        target, files = self.plan(name, area, goal)
        made: list[Path] = []
        try:
            if not target.parent.exists():
                target.parent.mkdir()
                made.append(target.parent)
            target.mkdir()  # fails rather than reuse a folder
            made.append(target)
            for filename, content in files.items():
                path = target / filename
                with path.open("x", encoding="utf-8", newline="\n") as handle:
                    made.append(path)
                    handle.write(content)
        except OSError as error:
            # Only what this call made is removed, newest first.
            for path in reversed(made):
                with contextlib.suppress(OSError):
                    path.rmdir() if path.is_dir() else path.unlink()
            raise WizardError(
                f"The folder could not be created ({type(error).__name__})."
            ) from error
        return target, files

    def relative(self, target: Path) -> str:
        assert self.root is not None
        return target.relative_to(self.root).as_posix()
