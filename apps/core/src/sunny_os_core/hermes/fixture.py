"""A self-contained Hermes: projects, chats, streaming replies and a replayed event log."""

from __future__ import annotations

import asyncio
import contextlib
import itertools
import json
from datetime import timedelta
from importlib import resources

from ..clock import Clock, iso
from ..schemas import (
    AgentEvent,
    ApprovalItem,
    BoardColumn,
    ChatDelta,
    ChatList,
    ChatMessage,
    ChatRow,
    ChatThread,
    FileEntry,
    FileList,
    GitFile,
    GitStatus,
    LiveSession,
    ModelChoice,
    ModelOptions,
    ModelProvider,
    ModelResult,
    ProjectDetail,
    ProjectSummary,
    QuestionItem,
    SessionCreated,
    Subagent,
    SubagentOutput,
    SubagentsData,
    ToolCall,
    Workspace,
    Workspaces,
    Worktree,
)
from .base import (
    HermesAdapter,
    Note,
    NotesRead,
    ScheduledJob,
    Status,
    Usage,
    UsageDay,
)
from .fake_llm import respond

ROOT = "/mnt/tank/projects/area/project"

PROJECTS = {
    "sunny-os": ("default", 41, 12.84),
    "homelab": ("default", 23, 4.10),
    "fsae-cad": ("school", 18, 6.55),
    "acct-2100": ("school", 9, 1.20),
    "ledger": ("finance", 31, 9.72),
}

PROJECT_SESSIONS = {
    "sunny-os": [("s-par-1", "Build observer renderer"), ("s-par-2", "Sleep scenario tests")],
    "homelab": [("s-home-1", "Add GPU metrics exporter"), ("s-home-2", "ZFS scrub report")],
    "fsae-cad": [("s-fsae-1", "Front upright load cases")],
    "acct-2100": [("s-acct-1", "Chapter 9 review sheet")],
    "ledger": [("s-led-1", "Budget review"), ("s-led-2", "Nightly reconciliation")],
}

SAMPLE_MODELS = [
    ("sample-cloud", "Sample Cloud", ["sample-large", "sample-small", "sample-expensive"]),
    ("sample-other", "Sample Other", ["other-fast"]),
]

CHATS = [
    ("c-1", "default", "Packing list for the Michigan competition", True),
    ("c-2", "default", "Compare M-700 and TrueNAS for core hosting", False),
    ("c-3", "school", "Explain bond amortization", False),
    ("c-4", "default", "Migraine log patterns", False),
    ("c-5", "finance", "Subscription audit", False),
]

REPLY = (
    "Fixture reply. The request reached core, core passed it to the fixture Hermes, "
    "and this text is streaming back one piece at a time.\n\n"
    "- No model was called.\n"
    "- Set `HERMES_URL` and the session token to use the real agent.\n"
)


class FixtureHermes(HermesAdapter):
    mode = "fixture"

    def __init__(self, clock: Clock, speed: float = 1.0, replay: bool = True) -> None:
        super().__init__()
        self.clock = clock
        self.speed = speed
        self.replay = replay
        self._ids = itertools.count(1)
        self._tasks: set[asyncio.Task] = set()
        self._live: dict[str, LiveSession] = {}
        self._moved: dict[str, str] = {}
        self._created: dict[str, str] = {}
        self._threads: dict[str, list[ChatMessage]] = {}
        self._default_model: dict[str, tuple[str, str]] = {}
        self._chat_models: dict[str, str] = {}
        self._chats: dict[str, ChatRow] = {}
        self._replying: set[str] = set()
        self.skills: dict[tuple[str, str], str] = {}
        self._approvals: dict[str, ApprovalItem] = {}
        self._questions: dict[str, QuestionItem] = {}
        self.log: list[dict] = json.loads(
            resources.files("sunny_os_core.fixtures").joinpath("events.fixture.json").read_text()
        )
        self._seed()

    def _ago(self, **delta: float) -> str:
        return iso(self.clock.now() - timedelta(**delta))

    def _seed(self) -> None:
        for index, (chat_id, profile, title, pinned) in enumerate(CHATS):
            self._chats[chat_id] = ChatRow(
                id=chat_id,
                profile=profile,
                title=title,
                preview="Fixture conversation.",
                last_active=self._ago(hours=3 + index * 7),
                message_count=3,
                pinned=pinned,
                source="sunny-os",
            )
        index = 0
        for project, sessions in PROJECT_SESSIONS.items():
            for session_id, title in sessions:
                index += 1
                self._chats[session_id] = ChatRow(
                    id=session_id,
                    profile=PROJECTS[project][0],
                    title=title,
                    preview=f"Session in {project}.",
                    last_active=self._ago(hours=index * 5),
                    message_count=3,
                    source="cli",
                )
        for chat_id, row in self._chats.items():
            self._threads[chat_id] = [
                ChatMessage(id=f"{chat_id}-1", role="user", text=row.title, ts=row.last_active),
                ChatMessage(
                    id=f"{chat_id}-2",
                    role="tool",
                    tool=ToolCall(
                        id="t1",
                        name="search_files",
                        context=row.title.lower(),
                        summary="4 matches",
                        duration_ms=310,
                    ),
                    ts=row.last_active,
                ),
                ChatMessage(
                    id=f"{chat_id}-3",
                    role="assistant",
                    text=f"Notes for **{row.title}** are on file.\n\n"
                    "| Item | State |\n| --- | --- |\n| Draft | done |\n| Review | open |",
                    ts=row.last_active,
                ),
            ]
        self._subagents = self._children()
        self._paused = False
        self._approvals["fx-approval-1"] = ApprovalItem(
            id="fx-approval-1",
            session_id="s-home-2",
            session_title="ZFS scrub report",
            project="homelab",
            command="zpool scrub tank",
            description="Starts a pool scrub on the TrueNAS host.",
            choices=["once", "session", "deny"],
            created_at=self._ago(minutes=12),
        )

    def _children(self) -> dict[str, Subagent]:
        def child(key: str, goal: str, tool: str, count: int, minutes: int) -> Subagent:
            return Subagent(
                id=key,
                session_id="s-par-2",
                session_title="Sleep scenario tests",
                goal=goal,
                model="fixture-model",
                status="running",
                tool_count=count,
                last_tool=tool,
                started_at=self._ago(minutes=minutes),
                controllable=True,
                can_redirect=True,
            )

        return {
            "sa-fx-1": child("sa-fx-1", "List the sleep scenarios with no test", "search", 7, 4),
            "sa-fx-2": child("sa-fx-2", "Run the sleep tests and report failures", "shell", 3, 2),
        }

    def _spawn(self, coroutine) -> None:
        task = asyncio.create_task(coroutine)
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    async def start(self) -> None:
        if self.replay:
            self._spawn(self._replay())

    async def stop(self) -> None:
        for task in list(self._tasks):
            task.cancel()
        for task in list(self._tasks):
            with contextlib.suppress(asyncio.CancelledError):
                await task

    # ── event replay ──────────────────────────────────────────────────────────

    async def _replay(self) -> None:
        while True:
            previous = 0.0
            for entry in self.log:
                await asyncio.sleep((entry["t"] - previous) / self.speed)
                previous = entry["t"]
                self.apply(entry)
            await asyncio.sleep(12 / self.speed)

    def apply(self, entry: dict) -> AgentEvent:
        """Turn one recorded log line into live state and an event."""
        now = iso(self.clock.now())
        project = entry["project"]
        profile = entry.get("profile") or PROJECTS.get(project, ("default",))[0]
        session_id = entry.get("session")
        kind = entry["type"]
        run_at = None
        if "run_in" in entry:
            run_at = iso(self.clock.now() + timedelta(seconds=entry["run_in"] / self.speed))
        event = AgentEvent(
            id=f"fx{next(self._ids)}",
            ts=now,
            type=kind,
            node=project,
            project=project,
            profile=profile,
            session_id=session_id,
            ref=entry.get("ref"),
            tool=entry.get("tool"),
            duration_ms=entry.get("duration_ms"),
            action=entry.get("action", ""),
            run_at=run_at,
        )
        if session_id:
            if kind == "session_end":
                self._live.pop(session_id, None)
            else:
                live = self._live.get(session_id) or LiveSession(
                    id=session_id,
                    title=self._chats[session_id].title,
                    project=project,
                    profile=profile,
                    status="working",
                )
                if kind == "tool_start":
                    live.tool, live.tool_started_at = entry.get("tool"), now
                elif kind == "tool_end":
                    live.tool, live.tool_started_at = None, None
                if kind == "approval":
                    live.status = "waiting"
                elif kind in ("approval_resolved", "tool_start"):
                    live.status = "working"
                self._live[session_id] = live
        if kind == "approval":
            ref = entry["ref"]
            self._approvals[ref] = ApprovalItem(
                id=ref,
                session_id=session_id or "",
                session_title=self._chats[session_id].title if session_id else "session",
                project=project,
                command=entry.get("action", ""),
                description="Replayed approval request.",
                choices=["once", "session", "always", "deny"],
                created_at=now,
            )
            self.emit_changed("approvals")
        elif kind == "approval_resolved":
            self._approvals.pop(entry.get("ref", ""), None)
            self.emit_changed("approvals")
        self.emit_agent(event)
        return event

    # ── adapter ───────────────────────────────────────────────────────────────

    async def status(self) -> Status:
        return Status("0.23.4-fixture", 12 + next(self._ids) % 9)

    async def live_sessions(self) -> list[LiveSession]:
        if self._live:
            return list(self._live.values())
        return [
            LiveSession(
                id="s-par-2",
                title="Sleep scenario tests",
                project="sunny-os",
                profile="default",
                status="idle",
            )
        ]

    async def approvals(self) -> list[ApprovalItem]:
        return list(self._approvals.values())

    async def questions(self) -> list[QuestionItem]:
        return list(self._questions.values())

    async def answer_question(self, question_id: str, answers: list[str]) -> None:
        item = self._questions.pop(question_id)
        self.emit_changed("questions")
        said = ", ".join(a for a in answers if a)
        self._spawn(
            self._reply(item.session_id, f"Using {said}." if said else "Using my best guess.")
        )

    def _ask_back(self, chat_id: str) -> None:
        """A sample question, for a message that says to ask first."""
        item = QuestionItem(
            id=f"fx-question-{next(self._ids)}",
            session_id=chat_id,
            session_title=self._chats[chat_id].title,
            question="I found two places this could go. Which one do you mean?",
            choices=["The project folder", "The notes folder"],
            created_at=iso(self.clock.now()),
        )
        self._questions[item.id] = item
        self.emit_question(item)
        self.emit_changed("questions")

    async def subagents(self) -> SubagentsData:
        return SubagentsData(
            subagents=list(self._subagents.values()),
            paused=self._paused,
            max_concurrent=3,
            max_depth=1,
        )

    async def subagent_output(self, subagent_id: str) -> SubagentOutput:
        child = self._subagents[subagent_id]
        return SubagentOutput(available=True, text=f"goal: {child.goal}\n{child.last_tool} ...\n")

    async def stop_subagent(self, subagent_id: str) -> None:
        del self._subagents[subagent_id]

    async def redirect_subagent(self, subagent_id: str, text: str) -> str:
        return "queued" if self._subagents[subagent_id].can_redirect else "rejected"

    async def pause_delegation(self, paused: bool) -> bool:
        self._paused = paused
        return paused

    async def respond_approval(self, approval_id: str, choice: str) -> None:
        item = self._approvals.pop(approval_id)
        self.emit_agent(
            AgentEvent(
                id=f"fx{next(self._ids)}",
                ts=iso(self.clock.now()),
                type="approval_resolved",
                node=item.project or "profile:default",
                project=item.project or "default",
                session_id=item.session_id,
                ref=approval_id,
                action=f"{choice}: {item.command}",
            )
        )
        self.emit_changed("approvals")

    def _summary(self, project: str) -> ProjectSummary:
        profile, count, cost = PROJECTS[project]
        return ProjectSummary(
            id=project,
            name=project,
            profile=profile,
            path=f"{ROOT}/{project}",
            session_count=count,
            last_active=self._ago(hours=list(PROJECTS).index(project) * 9 + 1),
            cost_usd=cost,
        )

    async def projects(self, profile: str) -> list[ProjectSummary]:
        return [self._summary(p) for p, meta in PROJECTS.items() if meta[0] == profile]

    async def project(self, profile: str, project_id: str) -> ProjectDetail:
        if project_id not in PROJECTS or PROJECTS[project_id][0] != profile:
            raise KeyError(project_id)
        ids = [s for s, _ in PROJECT_SESSIONS[project_id]]
        ids += [c for c, p in self._moved.items() if p.endswith(f"/{project_id}")]
        sessions = [self._chats[i] for i in ids]
        path = f"{ROOT}/{project_id}"
        return ProjectDetail(
            project=self._summary(project_id),
            sessions=sessions,
            board=[
                BoardColumn(name="todo", cards=["Wire real adapter", "Write release notes"]),
                BoardColumn(name="running", cards=[sessions[0].title]),
                BoardColumn(name="done", cards=["Initial import"]),
            ],
            git=GitStatus(
                branch="main",
                ahead=2,
                added=128,
                removed=31,
                files=[
                    GitFile(path="src/main.py", status="M", added=96, removed=31),
                    GitFile(path="docs/notes.md", status="?", added=32),
                ],
            ),
            worktrees=[
                Worktree(path=path, branch="main", main=True, sessions=[sessions[0].title]),
                Worktree(
                    path=f"{path}/.worktrees/experiment",
                    branch="agent/experiment",
                    sessions=[s.title for s in sessions[1:2]],
                ),
            ],
            agents_md=f"# {project_id}\n\nFixture AGENTS.md.\n\n- Run tests before committing.\n"
            "- Never push from a night job.\n",
        )

    async def chats(self, profile: str | None, query: str, limit: int, offset: int) -> ChatList:
        project_ids = {s for rows in PROJECT_SESSIONS.values() for s, _ in rows}
        rows = [
            c
            for c in self._chats.values()
            if c.id not in project_ids
            and c.id not in self._moved
            and (not profile or c.profile == profile)
        ]
        if query:
            needle = query.lower()
            rows = [
                c
                for c in rows
                if needle in c.title.lower()
                or any(needle in m.text.lower() for m in self._threads[c.id])
            ]
        rows.sort(key=lambda r: (r.pinned, r.last_active or ""), reverse=True)
        return ChatList(chats=rows[offset : offset + limit], total=len(rows))

    async def thread(self, profile: str, chat_id: str) -> ChatThread:
        return ChatThread(
            chat=self._chats[chat_id],
            messages=list(self._threads[chat_id]),
            running=chat_id in self._live and self._live[chat_id].status == "working",
            live_id=f"live-{chat_id}",
            model=self._chat_models.get(chat_id, "sample-large"),
        )

    async def running_chats(self, chat_ids: set[str]) -> set[str]:
        live = {i for i, s in self._live.items() if s.status in ("working", "waiting")}
        return (live | self._replying) & chat_ids

    async def create_session(
        self,
        profile: str,
        cwd: str | None,
        title: str | None,
        request_id: str,
        parent_id: str | None = None,
    ) -> SessionCreated:
        if request_id in self._created:
            chat_id = self._created[request_id]
        else:
            chat_id = f"n-{next(self._ids)}"
            self._created[request_id] = chat_id
            self._chats[chat_id] = ChatRow(
                id=chat_id,
                profile=profile,
                title=title or "New session",
                last_active=iso(self.clock.now()),
                source="sunny-os",
            )
            self._threads[chat_id] = []
            if cwd:
                self._moved[chat_id] = cwd
        return SessionCreated(id=chat_id, live_id=f"live-{chat_id}")

    async def submit(self, profile: str, chat_id: str, text: str) -> tuple[str, str]:
        chat = self._chats[chat_id]
        now = iso(self.clock.now())
        self._threads[chat_id].append(
            ChatMessage(id=f"{chat_id}-{next(self._ids)}", role="user", text=text, ts=now)
        )
        chat.last_active, chat.message_count = now, chat.message_count + 1
        if "ask me first" in text.lower() and self.may_ask():
            self._ask_back(chat_id)
            return f"live-{chat_id}", "streaming"
        self._replying.add(chat_id)
        self._spawn(self._reply(chat_id))
        return f"live-{chat_id}", "streaming"

    async def _reply(self, chat_id: str, reply: str = REPLY) -> None:
        def delta(kind: str, text: str = "", tool: ToolCall | None = None) -> None:
            self.emit_chat(
                ChatDelta(
                    session_id=chat_id,
                    live_id=f"live-{chat_id}",
                    kind=kind,  # type: ignore[arg-type]
                    text=text,
                    tool=tool,
                )
            )

        await asyncio.sleep(0.15 / self.speed)
        delta("start")
        tool_id = f"call-{next(self._ids)}"
        delta("tool", tool=ToolCall(id=tool_id, name="search_files", status="running"))
        await asyncio.sleep(0.4 / self.speed)
        done = ToolCall(id=tool_id, name="search_files", summary="2 matches", duration_ms=400)
        delta("tool", tool=done)
        for index in range(0, len(reply), 7):
            await asyncio.sleep(0.03 / self.speed)
            delta("delta", reply[index : index + 7])
        now = iso(self.clock.now())
        self._threads[chat_id] += [
            ChatMessage(id=f"{chat_id}-{tool_id}", role="tool", tool=done, ts=now),
            ChatMessage(id=f"{chat_id}-{next(self._ids)}", role="assistant", text=reply, ts=now),
        ]
        self._replying.discard(chat_id)
        delta("complete", reply)

    async def interrupt(self, profile: str, chat_id: str) -> None:
        self._live.pop(chat_id, None)

    async def update_chat(
        self, profile: str, chat_id: str, title: str | None, pinned: bool | None
    ) -> None:
        chat = self._chats[chat_id]
        if title is not None:
            chat.title = title
        if pinned is not None:
            chat.pinned = pinned

    async def move_chat(self, profile: str, chat_id: str, cwd: str) -> None:
        if chat_id not in self._chats:
            raise KeyError(chat_id)
        self._moved[chat_id] = cwd

    async def workspaces(self, profile: str) -> Workspaces:
        return Workspaces(
            default_cwd=ROOT,
            items=[
                Workspace(name=p, path=f"{ROOT}/{p}")
                for p, meta in PROJECTS.items()
                if meta[0] == profile
            ],
        )

    async def files(self, path: str) -> FileList:
        path = (path or ROOT).rstrip("/")
        if path == ROOT:
            names = [(p, True) for p in PROJECTS]
        else:
            names = [("src", True), ("AGENTS.md", False), ("README.md", False), ("notes.md", False)]
        return FileList(
            path=path,
            entries=[FileEntry(name=n, path=f"{path}/{n}", directory=d) for n, d in names],
        )

    async def model_options(self, profile: str, refresh: bool = False) -> ModelOptions:
        provider, model = self._default_model.get(profile, ("sample-cloud", "sample-large"))
        return ModelOptions(
            providers=[
                ModelProvider(slug=slug, name=name, models=models, current=slug == provider)
                for slug, name, models in SAMPLE_MODELS
            ],
            model=model,
            provider=provider,
        )

    @staticmethod
    def _needs_yes(choice: ModelChoice) -> ModelResult | None:
        if choice.model == "sample-expensive" and not choice.confirm:
            return ModelResult(applied=False, confirm_message="sample-expensive costs more.")
        return None

    async def set_default_model(self, choice: ModelChoice) -> ModelResult:
        if asked := self._needs_yes(choice):
            return asked
        self._default_model[choice.profile] = (choice.provider, choice.model)
        return ModelResult(applied=True)

    async def set_chat_model(self, chat_id: str, choice: ModelChoice) -> ModelResult:
        if chat_id not in self._chats:
            raise KeyError(chat_id)
        if asked := self._needs_yes(choice):
            return asked
        self._chat_models[chat_id] = choice.model
        return ModelResult(applied=True)

    async def notes(self) -> NotesRead:
        return NotesRead(
            [
                Note("default", ("SOUL",), "# Sample SOUL\n\nBe brief.\n"),
                Note("default", ("MEMORY",), "# Sample memory\n\n- The lab is on Tuesdays.\n"),
                Note("default", ("Skills", "zfs-report"), "# zfs-report\n\nSummarise a scrub.\n"),
            ]
        )

    async def save_skill(self, profile: str, name: str, content: str, marker: str) -> None:
        self.skills[profile, name] = content

    async def usage(self, days: int) -> Usage:
        today = self.clock.now().date()
        rows = []
        for back in range(days - 1, -1, -1):
            day = today - timedelta(days=back)
            seed = day.toordinal()
            sessions = 2 + seed * 7 % 9
            tokens = sessions * (21000 + seed * 977 % 30000)
            rows.append(UsageDay(day.isoformat(), tokens, round(tokens * 4.2e-6, 2), sessions))
        calls = sum(r.sessions for r in rows) * 14
        return Usage(rows, calls, calls // 31)

    async def scheduled(self) -> list[ScheduledJob]:
        now = self.clock.now()
        return [
            ScheduledJob(
                "job-1", "nightly reconciliation", iso(now + timedelta(minutes=18)), "ledger"
            ),
            ScheduledJob("job-2", "scrub report", iso(now + timedelta(hours=5)), "homelab"),
        ]

    async def oneshot(self, instructions: str, text: str, max_tokens: int = 800) -> str:
        return respond(instructions, text)
