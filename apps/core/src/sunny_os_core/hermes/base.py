"""The only door to Hermes. Shapes are documented in docs/hermes-contract.md."""

from __future__ import annotations

import abc
from collections.abc import Callable
from dataclasses import dataclass, field

from ..schemas import (
    AgentEvent,
    ApprovalItem,
    ChatDelta,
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

# The newest Hermes the contract was read against. Older dashboard rows are from v0.23.4.
HERMES_TAG = "v1.0.0"


class HermesUnavailable(Exception):
    """Hermes is unreachable, unconfigured or refused the request."""


class HermesProfileMissing(HermesUnavailable):
    """Hermes answered that the named profile does not exist."""


class HermesNotFound(HermesUnavailable):
    """Hermes answered 404 for something other than a profile."""


@dataclass
class UsageDay:
    day: str
    tokens: int
    cost_usd: float
    sessions: int


@dataclass
class Usage:
    days: list[UsageDay] = field(default_factory=list)
    tool_calls: int = 0
    tool_failures: int | None = None


@dataclass
class ScheduledJob:
    id: str
    name: str
    run_at: str
    project: str | None = None
    last_run_at: str | None = None
    last_failed: bool = False


@dataclass
class Status:
    version: str | None
    latency_ms: int


Listener = Callable[[str, object], None]


@dataclass
class Note:
    """A Markdown file Hermes runs on. ``path`` is its place inside the profile."""

    profile: str
    path: tuple[str, ...]
    text: str


@dataclass
class NotesRead:
    notes: list[Note] = field(default_factory=list)
    #: What could not be read, named for the owner.
    failed: list[str] = field(default_factory=list)


class HermesAdapter(abc.ABC):
    mode: str = "real"

    def __init__(self) -> None:
        self._listeners: list[Listener] = []

    def on(self, listener: Listener) -> None:
        """Receive ``("agent", AgentEvent)``, ``("chat", ChatDelta)`` and
        ``("changed", name)`` notifications."""
        self._listeners.append(listener)

    def emit_agent(self, event: AgentEvent) -> None:
        for listener in self._listeners:
            listener("agent", event)

    def emit_chat(self, delta: ChatDelta) -> None:
        for listener in self._listeners:
            listener("chat", delta)

    #: Whether someone is there to answer. While nobody is, questions are skipped at once, so
    #: that work done overnight does not wait for them.
    may_ask: Callable[[], bool] = staticmethod(lambda: True)

    def emit_question(self, item: QuestionItem) -> None:
        for listener in self._listeners:
            listener("question", item)

    def emit_changed(self, what: str) -> None:
        for listener in self._listeners:
            listener("changed", what)

    async def start(self) -> None:
        return None

    async def stop(self) -> None:
        return None

    @abc.abstractmethod
    async def status(self) -> Status: ...

    @abc.abstractmethod
    async def live_sessions(self) -> list[LiveSession]: ...

    @abc.abstractmethod
    async def approvals(self) -> list[ApprovalItem]: ...

    @abc.abstractmethod
    async def respond_approval(self, approval_id: str, choice: str) -> None: ...

    @abc.abstractmethod
    async def questions(self) -> list[QuestionItem]: ...

    @abc.abstractmethod
    async def answer_question(self, question_id: str, answers: list[str]) -> None:
        """Passes on what the owner picked or typed. An empty list skips the question."""

    @abc.abstractmethod
    async def subagents(self) -> SubagentsData: ...

    @abc.abstractmethod
    async def subagent_output(self, subagent_id: str) -> SubagentOutput: ...

    @abc.abstractmethod
    async def stop_subagent(self, subagent_id: str) -> None: ...

    @abc.abstractmethod
    async def redirect_subagent(self, subagent_id: str, text: str) -> str:
        """Add an instruction to a running child; returns ``queued`` or ``rejected``."""

    @abc.abstractmethod
    async def pause_delegation(self, paused: bool) -> bool:
        """Block or allow new children in all of Hermes; returns the new state."""

    @abc.abstractmethod
    async def projects(self, profile: str) -> list[ProjectSummary]: ...

    @abc.abstractmethod
    async def project(self, profile: str, project_id: str) -> ProjectDetail: ...

    @abc.abstractmethod
    async def chats(self, profile: str | None, query: str, limit: int, offset: int) -> ChatList: ...

    @abc.abstractmethod
    async def thread(self, profile: str, chat_id: str) -> ChatThread: ...

    @abc.abstractmethod
    async def create_session(
        self,
        profile: str,
        cwd: str | None,
        title: str | None,
        request_id: str,
        parent_id: str | None = None,
    ) -> SessionCreated: ...

    @abc.abstractmethod
    async def running_chats(self, chat_ids: set[str]) -> set[str]:
        """Which of these chats have a turn in progress or waiting on an answer."""

    @abc.abstractmethod
    async def submit(self, profile: str, chat_id: str, text: str) -> tuple[str, str]:
        """Send a turn; returns ``(live_session_id, status)``."""

    @abc.abstractmethod
    async def interrupt(self, profile: str, chat_id: str) -> None: ...

    @abc.abstractmethod
    async def update_chat(
        self, profile: str, chat_id: str, title: str | None, pinned: bool | None
    ) -> None: ...

    @abc.abstractmethod
    async def move_chat(self, profile: str, chat_id: str, cwd: str) -> None: ...

    @abc.abstractmethod
    async def workspaces(self, profile: str) -> Workspaces: ...

    @abc.abstractmethod
    async def files(self, path: str) -> FileList: ...

    @abc.abstractmethod
    async def model_options(self, profile: str, refresh: bool = False) -> ModelOptions: ...

    @abc.abstractmethod
    async def set_default_model(self, choice: ModelChoice) -> ModelResult:
        """Saved in Hermes's own configuration: what new chats start with."""

    @abc.abstractmethod
    async def set_chat_model(self, chat_id: str, choice: ModelChoice) -> ModelResult:
        """For this chat only."""

    async def system_stats(self) -> dict:
        """CPU, memory and disk of the machine Hermes runs on."""
        raise HermesUnavailable("no machine figures")

    @abc.abstractmethod
    async def notes(self) -> NotesRead:
        """Each profile's SOUL, memory files and skills. Read only."""

    @abc.abstractmethod
    async def save_skill(self, profile: str, name: str, content: str, marker: str) -> None:
        """Create or replace a skill. One that lacks ``marker`` is someone else's and is kept."""

    @abc.abstractmethod
    async def usage(self, days: int) -> Usage: ...

    @abc.abstractmethod
    async def scheduled(self) -> list[ScheduledJob]: ...

    @abc.abstractmethod
    async def oneshot(self, instructions: str, text: str, max_tokens: int = 800) -> str:
        """A single completion with no tools. Every LLM call in Sunny OS goes through here."""
