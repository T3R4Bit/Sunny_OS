"""Hermes with no address: every call says what to set."""

from __future__ import annotations

from typing import NoReturn

from ..schemas import (
    ApprovalItem,
    ChatList,
    ChatThread,
    FileList,
    LiveSession,
    ModelChoice,
    ModelOptions,
    ModelResult,
    ProjectDetail,
    ProjectSummary,
    QuestionItem,
    SessionCreated,
    SubagentOutput,
    SubagentsData,
    Workspaces,
)
from .base import (
    HermesAdapter,
    HermesUnavailable,
    NotesRead,
    ScheduledJob,
    Status,
    Usage,
)


def _refuse() -> NoReturn:
    raise HermesUnavailable("Set HERMES_URL and HERMES_DASHBOARD_SESSION_TOKEN")


class UnconfiguredHermes(HermesAdapter):
    mode = "unconfigured"

    async def status(self) -> Status:
        _refuse()

    async def live_sessions(self) -> list[LiveSession]:
        _refuse()

    async def approvals(self) -> list[ApprovalItem]:
        _refuse()

    async def questions(self) -> list[QuestionItem]:
        _refuse()

    async def answer_question(self, question_id: str, answers: list[str]) -> None:
        _refuse()

    async def respond_approval(self, approval_id: str, choice: str) -> None:
        _refuse()

    async def subagents(self) -> SubagentsData:
        _refuse()

    async def subagent_output(self, subagent_id: str) -> SubagentOutput:
        _refuse()

    async def stop_subagent(self, subagent_id: str) -> None:
        _refuse()

    async def redirect_subagent(self, subagent_id: str, text: str) -> str:
        _refuse()

    async def pause_delegation(self, paused: bool) -> bool:
        _refuse()

    async def projects(self, profile: str) -> list[ProjectSummary]:
        _refuse()

    async def project(self, profile: str, project_id: str) -> ProjectDetail:
        _refuse()

    async def chats(self, profile: str | None, query: str, limit: int, offset: int) -> ChatList:
        _refuse()

    async def thread(self, profile: str, chat_id: str) -> ChatThread:
        _refuse()

    async def create_session(
        self,
        profile: str,
        cwd: str | None,
        title: str | None,
        request_id: str,
        parent_id: str | None = None,
    ) -> SessionCreated:
        _refuse()

    async def running_chats(self, chat_ids: set[str]) -> set[str]:
        _refuse()

    async def submit(self, profile: str, chat_id: str, text: str) -> tuple[str, str]:
        _refuse()

    async def interrupt(self, profile: str, chat_id: str) -> None:
        _refuse()

    async def update_chat(
        self, profile: str, chat_id: str, title: str | None, pinned: bool | None
    ) -> None:
        _refuse()

    async def move_chat(self, profile: str, chat_id: str, cwd: str) -> None:
        _refuse()

    async def workspaces(self, profile: str) -> Workspaces:
        _refuse()

    async def files(self, path: str) -> FileList:
        _refuse()

    async def model_options(self, profile: str, refresh: bool = False) -> ModelOptions:
        _refuse()

    async def set_default_model(self, choice: ModelChoice) -> ModelResult:
        _refuse()

    async def set_chat_model(self, chat_id: str, choice: ModelChoice) -> ModelResult:
        _refuse()

    async def notes(self) -> NotesRead:
        _refuse()

    async def save_skill(self, profile: str, name: str, content: str, marker: str) -> None:
        _refuse()

    async def usage(self, days: int) -> Usage:
        _refuse()

    async def scheduled(self) -> list[ScheduledJob]:
        _refuse()

    async def oneshot(self, instructions: str, text: str, max_tokens: int = 800) -> str:
        _refuse()
