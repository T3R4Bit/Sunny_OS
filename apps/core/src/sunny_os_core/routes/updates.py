"""How the server's own updates went: the last run of the update script and the ones before it."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ..schemas import ServerUpdates
from ..server_updates import load
from .deps import Core, get_core, require

router = APIRouter(prefix="/api/updates", tags=["updates"])


@router.get("", response_model=ServerUpdates, dependencies=[Depends(require("read"))])
def server_updates(core: Core = Depends(get_core)) -> ServerUpdates:
    return load(core.settings.update_dir)
