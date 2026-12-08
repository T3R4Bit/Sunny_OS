"""Mail summaries. Nothing here opts in to the kiosk, and no route returns a message body."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from ..schemas import MailData, Ok
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["mail"], dependencies=[Depends(require("chat"))])


@router.get("/mail", response_model=MailData)
async def mail(core: Core = Depends(get_core)) -> MailData:
    return core.mail.data()


@router.post("/mail/check", response_model=Ok)
async def check_mail(core: Core = Depends(get_core)) -> Ok:
    core.spawn(core.mail.read_new("now"))
    return Ok()
