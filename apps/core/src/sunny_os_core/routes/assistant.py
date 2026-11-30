"""Asking Sunny, and starting a project.

None of these routes opts in to the kiosk.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from ..assistant.wizard import QUESTIONS, WizardError
from ..auth import Device
from ..schemas import (
    AskAnswer,
    AskIn,
    PlannedFile,
    ProjectAnswers,
    ProjectPlan,
    Wizard,
    WizardQuestion,
)
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["assistant"])
read = require("read")
write = require("chat")


@router.post("/ask", response_model=AskAnswer)
async def ask(
    body: AskIn, device: Device = Depends(write), core: Core = Depends(get_core)
) -> AskAnswer:
    """May call a model through Hermes, so it needs the chat scope and is limited."""
    if not core.ask_limit.allow(device.id):
        raise HTTPException(429, "too many questions; wait a minute")
    return await core.asker.ask(body.question)


# ── project wizard ────────────────────────────────────────────────────────────

# Async, so two creations are never written at once.


@router.get("/wizard", response_model=Wizard, dependencies=[Depends(read)])
async def wizard(core: Core = Depends(get_core)) -> Wizard:
    reason = ""
    try:
        core.wizard.check()
    except (WizardError, OSError) as error:
        reason = str(error) if isinstance(error, WizardError) else "The folder cannot be read."
    return Wizard(
        available=not reason,
        reason=reason,
        questions=[WizardQuestion.model_validate({"id": i, "text": t}) for i, t in QUESTIONS],
        areas=core.wizard.areas(),
        fixture=core.wizard.mode == "fixture",
    )


def _plan(core: Core, answers: ProjectAnswers, *, create: bool) -> ProjectPlan:
    work = core.wizard.create if create else core.wizard.plan
    try:
        target, files = work(answers.name, answers.area, answers.goal)
    except WizardError as error:
        return ProjectPlan(ok=False, error=str(error))
    except OSError:
        return ProjectPlan(ok=False, error="The projects folder cannot be read.")
    return ProjectPlan(
        ok=True,
        folder=core.wizard.relative(target),
        path=str(target),
        files=[PlannedFile(name=n, content=c) for n, c in files.items()],
        created=create,
    )


@router.post("/wizard/preview", response_model=ProjectPlan, dependencies=[Depends(write)])
async def preview(body: ProjectAnswers, core: Core = Depends(get_core)) -> ProjectPlan:
    """What would be made. Writes nothing."""
    return _plan(core, body, create=False)


@router.post("/wizard/create", response_model=ProjectPlan, dependencies=[Depends(write)])
async def create(body: ProjectAnswers, core: Core = Depends(get_core)) -> ProjectPlan:
    return _plan(core, body, create=True)
