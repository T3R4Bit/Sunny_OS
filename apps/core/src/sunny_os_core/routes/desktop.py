"""The desktop app's updates: the installer GitHub built and signed, served from core.

The app checks the signature itself before running the installer, so a changed file is refused.
"""

from __future__ import annotations

import json
import re

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse

from ..schemas import DesktopUpdate
from .deps import Core, get_core, require

router = APIRouter(prefix="/api/desktop", tags=["desktop"])
read = require("read")
FILE = re.compile(r"^[A-Za-z0-9._-]+\.exe$")


def _latest(core: Core) -> dict | None:
    folder = core.settings.desktop_dir
    if not folder or not (folder / "latest.json").is_file():
        return None
    data = json.loads((folder / "latest.json").read_text(encoding="utf-8"))
    if not FILE.match(str(data.get("file", ""))) or not (folder / data["file"]).is_file():
        return None
    return data


@router.get("/update", response_model=DesktopUpdate, dependencies=[Depends(read)])
def update(core: Core = Depends(get_core)) -> DesktopUpdate:
    data = _latest(core)
    if not data:
        return DesktopUpdate()
    return DesktopUpdate(version=data["version"], signature=data["signature"])


@router.get("/installer", dependencies=[Depends(read)])
def installer(core: Core = Depends(get_core)) -> FileResponse:
    data = _latest(core)
    if not data or not core.settings.desktop_dir:
        raise HTTPException(404, "this core has no desktop installer")
    return FileResponse(
        core.settings.desktop_dir / data["file"], media_type="application/octet-stream"
    )
