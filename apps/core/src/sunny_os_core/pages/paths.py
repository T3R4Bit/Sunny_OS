"""Where a page may live. A page is named by its path in the vault, without ``.md``."""

from __future__ import annotations

import re
import unicodedata
from pathlib import Path, PurePosixPath

#: Files Sunny OS keeps in a folder: what is in it, and a project's memory.
CONTENTS = "__d"
MEMORY = "__m"
PROJECTS = "projects"
CALENDAR = "calendar"
TRASH = ".trash"
#: Folders that Sunny OS writes itself. Their pages can be read but not changed.
GENERATED = ("Hermes", "Health checks", "debriefs")

NAME_LIMIT = 100
DEPTH_LIMIT = 10
#: Characters Windows, Obsidian or a link cannot hold in a name.
_BAD = re.compile(r'[\x00-\x1f\x7f<>:"/\\|?*\[\]#^]')
_RESERVED = re.compile(r"(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?", re.IGNORECASE)


class PathRefused(Exception):
    """Says why a name or path cannot be used."""


def clean_name(name: str) -> str:
    """A title as a file name. Refuses one that would be changed beyond its spacing."""
    name = unicodedata.normalize("NFC", " ".join(name.split()))
    if not name:
        raise PathRefused("A page needs a name.")
    if len(name) > NAME_LIMIT:
        raise PathRefused(f"A name can be at most {NAME_LIMIT} characters.")
    if found := _BAD.search(name):
        raise PathRefused(f"A name cannot contain {found[0]!r}.")
    if name.startswith((".", "__")) or name.endswith(".") or _RESERVED.fullmatch(name):
        raise PathRefused(f"{name} cannot be used as a name.")
    return name


def check(path: str) -> str:
    """A page path from a client or an agent, refused unless it stays inside the vault."""
    parts = unicodedata.normalize("NFC", path.strip().removesuffix(".md")).strip("/").split("/")
    if len(parts) > DEPTH_LIMIT:
        raise PathRefused(f"Pages can be at most {DEPTH_LIMIT} deep.")
    last = parts.pop()
    cleaned = [clean_name(p) for p in parts]
    return "/".join([*cleaned, last if last == MEMORY and cleaned else clean_name(last)])


def join(parent: str, name: str) -> str:
    return f"{parent}/{name}" if parent else name


def parent_of(path: str) -> str:
    return path.rpartition("/")[0]


def name_of(path: str) -> str:
    return path.rpartition("/")[2]


def generated(path: str) -> bool:
    return path.split("/", 1)[0].casefold() in {g.casefold() for g in GENERATED}


def file_of(root: Path, path: str) -> Path:
    """The file of a checked path. Refuses one that a link would lead out of the vault."""
    target = root.joinpath(*PurePosixPath(path).parts)
    target = target.with_name(target.name + ".md")
    if not target.resolve().is_relative_to(root.resolve()):
        raise PathRefused("That page is outside the vault.")
    return target
