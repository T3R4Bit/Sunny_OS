"""Projects, chats, approvals and files: the Hermes proxy."""

from __future__ import annotations

from collections.abc import Awaitable

from fastapi import APIRouter, Depends, HTTPException, Query

from ..hermes import HermesUnavailable
from ..schemas import (
    ApprovalDecision,
    ApprovalsData,
    ChatList,
    ChatMove,
    ChatPatch,
    ChatSplit,
    ChatSplitResult,
    ChatThread,
    FileList,
    ModelChoice,
    ModelOptions,
    ModelResult,
    Ok,
    ProfileGroup,
    ProjectDetail,
    ProjectList,
    PromptAccepted,
    PromptIn,
    QuestionAnswer,
    SessionCreated,
    SessionNew,
    Workspaces,
)
from ..sleep.service import chat_phrase
from ..splits import SplitRefused
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["workspace"])
read = require("read")
chat = require("chat")


async def hermes_call[T](work: Awaitable[T]) -> T:
    try:
        return await work
    except KeyError as error:
        raise HTTPException(404, "not found") from error
    except HermesUnavailable as error:
        raise HTTPException(502, f"Hermes unavailable: {error}") from error


@router.get("/projects", response_model=ProjectList, dependencies=[Depends(read)])
async def projects(core: Core = Depends(get_core)) -> ProjectList:
    groups = []
    for profile in core.settings.profiles:
        found = await hermes_call(core.hermes.projects(profile))
        groups.append(ProfileGroup(profile=profile, projects=found))
    return ProjectList(groups=groups)


@router.get(
    "/projects/{profile}/{project_id}",
    response_model=ProjectDetail,
    dependencies=[Depends(read)],
)
async def project(profile: str, project_id: str, core: Core = Depends(get_core)) -> ProjectDetail:
    return await hermes_call(core.hermes.project(profile, project_id))


@router.get("/chats", response_model=ChatList, dependencies=[Depends(read)])
async def chats(
    q: str = Query("", max_length=200),
    profile: str | None = None,
    limit: int = Query(50, ge=1, le=100),
    offset: int = Query(0, ge=0),
    core: Core = Depends(get_core),
) -> ChatList:
    return await hermes_call(core.hermes.chats(profile, q.strip(), limit, offset))


@router.get("/chats/{chat_id}", response_model=ChatThread, dependencies=[Depends(read)])
async def thread(
    chat_id: str, profile: str = "default", core: Core = Depends(get_core)
) -> ChatThread:
    return core.splits.link(await hermes_call(core.hermes.thread(profile, chat_id)))


@router.patch("/chats/{chat_id}", response_model=Ok, dependencies=[Depends(chat)])
async def patch_chat(chat_id: str, body: ChatPatch, core: Core = Depends(get_core)) -> Ok:
    await hermes_call(core.hermes.update_chat(body.profile, chat_id, body.title, body.pinned))
    return Ok()


@router.post("/chats/{chat_id}/move", response_model=Ok, dependencies=[Depends(chat)])
async def move_chat(chat_id: str, body: ChatMove, core: Core = Depends(get_core)) -> Ok:
    await hermes_call(core.hermes.move_chat(body.profile, chat_id, body.cwd))
    return Ok()


@router.post("/sessions", response_model=SessionCreated, dependencies=[Depends(chat)])
async def new_session(body: SessionNew, core: Core = Depends(get_core)) -> SessionCreated:
    return await hermes_call(
        core.hermes.create_session(body.profile, body.cwd, body.title, body.request_id)
    )


@router.post(
    "/chats/{chat_id}/messages", response_model=PromptAccepted, dependencies=[Depends(chat)]
)
async def send(chat_id: str, body: PromptIn, core: Core = Depends(get_core)) -> PromptAccepted:
    core.sleep.signal("activity", "chat")
    # "good night" typed to Sunny counts as the toggle; the message is still delivered.
    if target := chat_phrase(body.text):
        core.sleep.toggle(target, f"chat: {body.text[:60]}")
    text = body.text
    if body.attachments:
        text += "\n\n" + "\n".join(f"@file:{path}" for path in body.attachments)
    live_id, status = await hermes_call(core.hermes.submit(body.profile, chat_id, text))
    return PromptAccepted(live_id=live_id, status=status)


@router.post("/chats/{chat_id}/split", response_model=ChatSplitResult, dependencies=[Depends(chat)])
async def split(chat_id: str, body: ChatSplit, core: Core = Depends(get_core)) -> ChatSplitResult:
    core.sleep.signal("activity", "chat")
    work = core.splits.split(body.profile, chat_id, body.tasks, body.request_id)
    try:
        return ChatSplitResult(children=await hermes_call(work))
    except SplitRefused as error:
        raise HTTPException(409, str(error)) from error


@router.post("/chats/{chat_id}/interrupt", response_model=Ok, dependencies=[Depends(chat)])
async def interrupt(chat_id: str, profile: str = "default", core: Core = Depends(get_core)) -> Ok:
    await hermes_call(core.hermes.interrupt(profile, chat_id))
    return Ok()


@router.get("/models", response_model=ModelOptions, dependencies=[Depends(chat)])
async def models(
    profile: str = "default", refresh: bool = False, core: Core = Depends(get_core)
) -> ModelOptions:
    found = await hermes_call(core.hermes.model_options(profile, refresh))
    return found.model_copy(update={"profiles": core.settings.profiles})


@router.put("/models/default", response_model=ModelResult, dependencies=[Depends(require("admin"))])
async def default_model(body: ModelChoice, core: Core = Depends(get_core)) -> ModelResult:
    return await hermes_call(core.hermes.set_default_model(body))


@router.put("/chats/{chat_id}/model", response_model=ModelResult, dependencies=[Depends(chat)])
async def chat_model(
    chat_id: str, body: ModelChoice, core: Core = Depends(get_core)
) -> ModelResult:
    return await hermes_call(core.hermes.set_chat_model(chat_id, body))


@router.get("/approvals", response_model=ApprovalsData, dependencies=[Depends(read)])
async def approvals(core: Core = Depends(get_core)) -> ApprovalsData:
    return ApprovalsData(pending=await hermes_call(core.hermes.approvals()))


@router.post(
    "/approvals/{approval_id}",
    response_model=Ok,
    dependencies=[Depends(require("approve"))],
)
async def decide(approval_id: str, body: ApprovalDecision, core: Core = Depends(get_core)) -> Ok:
    pending = await hermes_call(core.hermes.approvals())
    item = next((a for a in pending if a.id == approval_id), None)
    if not item:
        raise HTTPException(404, "that approval is no longer pending")
    if body.choice != "deny" and body.choice not in item.choices:
        raise HTTPException(422, f"choices are: {', '.join(item.choices)}")
    await hermes_call(core.hermes.respond_approval(approval_id, body.choice))
    await core.widgets.refresh("approvals")
    return Ok()


@router.post("/questions/{question_id}", response_model=Ok, dependencies=[Depends(chat)])
async def answer(question_id: str, body: QuestionAnswer, core: Core = Depends(get_core)) -> Ok:
    """Answers what an agent asked, or skips it with no answers."""
    try:
        await core.hermes.answer_question(question_id, [a for a in body.answers if a])
    except KeyError as error:
        raise HTTPException(404, "that question is no longer open") from error
    except HermesUnavailable as error:
        raise HTTPException(502, f"Hermes unavailable: {error}") from error
    await core.widgets.refresh("questions")
    return Ok()


@router.get("/files", response_model=FileList, dependencies=[Depends(chat)])
async def files(path: str = Query("", max_length=1000), core: Core = Depends(get_core)) -> FileList:
    return await hermes_call(core.hermes.files(path))


@router.get("/workspaces", response_model=Workspaces, dependencies=[Depends(read)])
async def workspaces(profile: str = "default", core: Core = Depends(get_core)) -> Workspaces:
    return await hermes_call(core.hermes.workspaces(profile))
