from __future__ import annotations

from fastapi import APIRouter, Depends

from ..routes.deps import Core, get_core, require
from ..schemas import Money

router = APIRouter(prefix="/api/money", tags=["money"])


@router.get("", response_model=Money, dependencies=[Depends(require("finance:read"))])
async def money(core: Core = Depends(get_core)) -> Money:
    return await core.money.overview()
