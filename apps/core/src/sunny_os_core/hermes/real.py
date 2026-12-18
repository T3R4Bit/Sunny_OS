"""Hermes over HTTP and /api/ws. Every shape used here is listed in docs/hermes-contract.md.

Two wires answer on ``/api/ws``. The 0.23 standalone dashboard runs chats itself. A gateway that
owns sessions (Hermes 1.0's default, where the dashboard relays the socket to it) speaks the
canonical wire: stricter parameters, revision-fenced edits, and approvals as events.
``gateway.ready`` says which one this connection reached.
"""

from __future__ import annotations

import asyncio
import contextlib
import itertools
import json
import logging
import re
import time
import uuid
from collections.abc import Coroutine
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote, urlencode, urlsplit, urlunsplit

import httpx
import websockets

from ..clock import Clock, iso
from ..schemas import (
    ApprovalItem,
    BoardColumn,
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
    HermesNotFound,
    HermesProfileMissing,
    HermesUnavailable,
    Note,
    NotesRead,
    ScheduledJob,
    Status,
    Usage,
    UsageDay,
)
from .events import SessionMeta, agent_event, clip, normalize

log = logging.getLogger(__name__)

CHOICES = ["once", "session", "always", "deny"]
# A prompt Sunny OS has no card for is declined as "not shown". Any other error code
# settles the prompt, cancelling it for every other client attached to the session.
_NOT_SHOWN = 4404
_PROFILE_UNAVAILABLE = 4064
_NO_SUCH_PROFILE = re.compile(r"^Profile '.*' does not exist\.$")
_REASON = re.compile(r"^[a-z_]{1,40}$")
# A gateway's admission receipt says "started" where the dashboard said "streaming".
_RECEIPT_STATUS = {"started": "streaming"}
# Refusals of a stale fence carry the fresh value under these keys: fence param -> error.data key.
_FENCES = {"expected_revision": "revision", "expected_generation": "execution_generation"}


class HermesRefused(HermesUnavailable):
    """Hermes refused a request with a bounded reason code (``error.data.reason``)."""

    def __init__(self, message: str, reason: str, data: dict) -> None:
        super().__init__(message)
        self.reason = reason
        self.data = data


def _when(value: Any) -> str | None:
    if isinstance(value, int | float) and value > 0:
        return datetime.fromtimestamp(value, UTC).isoformat(timespec="seconds")
    return str(value) if value else None


def _refusal(response: httpx.Response) -> str:
    """Hermes's short reason code if it sent one, otherwise the status. Never free text."""
    try:
        detail = response.json().get("detail")
    except (ValueError, AttributeError):
        detail = None
    if isinstance(detail, str) and _REASON.match(detail):
        return f"HTTP {response.status_code}, {detail}"
    return f"HTTP {response.status_code}"


def _git_letter(row: dict) -> str:
    """Hermes flags each changed file instead of naming a status."""
    if row.get("conflicted"):
        return "U"
    if row.get("untracked"):
        return "?"
    return "M" if row.get("staged") or row.get("unstaged") else "?"


def _rows(payload: Any, *keys: str) -> list[dict]:
    """A list of objects, whether bare or wrapped under one of ``keys``."""
    if isinstance(payload, dict):
        for key in keys:
            if isinstance(payload.get(key), list):
                payload = payload[key]
                break
    return [r for r in payload if isinstance(r, dict)] if isinstance(payload, list) else []


@dataclass
class _Asked:
    """Where a question came from, and what was said so far."""

    request_id: str
    live_id: str
    #: Which of a request's questions, on the 0.23 wire.
    qid: str
    #: The turn it belongs to, on the gateway wire.
    generation: int | None
    answered: bool = False
    answer: str | None = None

    @property
    def key(self) -> str:
        return f"{self.request_id}#{self.qid}"


class RealHermes(HermesAdapter):
    mode = "real"

    def __init__(
        self,
        url: str,
        token: str,
        profiles: list[str],
        clock: Clock,
        http: httpx.AsyncClient | None = None,
    ) -> None:
        super().__init__()
        self.url = url.rstrip("/")
        self.token = token
        self.profiles = profiles
        self.clock = clock
        self.http = http or httpx.AsyncClient(
            base_url=self.url, headers={"Authorization": f"Bearer {token}"}, timeout=20
        )
        self._ws: Any = None
        self._ids = itertools.count(1)
        self._pending: dict[int, asyncio.Future] = {}
        self._connected = asyncio.Event()
        self._tasks: list[asyncio.Task] = []
        self._sessions: dict[str, SessionMeta] = {}
        self._approvals: dict[str, ApprovalItem] = {}
        self._approval_live: dict[str, tuple[str, str]] = {}
        # Cards raised by a gateway, keyed by prompt id: the turn each one belongs to.
        self._approval_generation: dict[str, int] = {}
        #: Open questions by "<request>#<question>". A 0.23 request can hold several.
        self._questions: dict[str, QuestionItem] = {}
        self._question_from: dict[str, _Asked] = {}
        # Set from ``gateway.ready``: this connection reached a gateway that owns sessions.
        self._canonical = False
        self._project_of: dict[str, tuple[str, str]] = {}
        self._missing: set[str] = set()

    # ── connection ────────────────────────────────────────────────────────────

    @property
    def wire(self) -> str:
        """Which wire the current connection speaks: ``gateway`` or ``dashboard``."""
        return "gateway" if self._canonical else "dashboard"

    def ws_url(self) -> str:
        parts = urlsplit(self.url)
        scheme = "wss" if parts.scheme == "https" else "ws"
        path = parts.path.rstrip("/") + "/api/ws"
        return urlunsplit((scheme, parts.netloc, path, urlencode({"token": self.token}), ""))

    async def start(self) -> None:
        self._tasks = [
            asyncio.create_task(self._connection_loop()),
            asyncio.create_task(self._watch_loop()),
        ]

    async def stop(self) -> None:
        for task in self._tasks:
            task.cancel()
        for task in self._tasks:
            with contextlib.suppress(asyncio.CancelledError):
                await task
        await self.http.aclose()

    async def _connection_loop(self) -> None:
        delay = 1.0
        while True:
            try:
                async with websockets.connect(
                    self.ws_url(), max_size=32 * 1024 * 1024, open_timeout=10
                ) as socket:
                    self._ws = socket
                    delay = 1.0
                    async for raw in socket:
                        for line in str(raw).splitlines():
                            if line.strip():
                                await self._frame(json.loads(line))
            except asyncio.CancelledError:
                raise
            except Exception as error:
                # The URL carries the token, so only the error type is logged.
                log.warning("hermes socket lost: %s", type(error).__name__)
            finally:
                self._ws = None
                self._connected.clear()
                for future in self._pending.values():
                    if not future.done():
                        future.set_exception(HermesUnavailable("connection lost"))
                self._pending.clear()
            await asyncio.sleep(delay)
            delay = min(delay * 2, 30)

    async def _send(self, frame: dict) -> None:
        if self._ws is None:
            raise HermesUnavailable("not connected to Hermes")
        await self._ws.send(json.dumps(frame))

    async def _ready(self) -> None:
        """Waits for the current connection's ready frame, which also names its wire."""
        try:
            await asyncio.wait_for(self._connected.wait(), 5)
        except TimeoutError as error:
            raise HermesUnavailable("not connected to Hermes") from error

    async def _gateway(self) -> bool:
        """Whether the current connection speaks the gateway wire. Read only after its ready
        frame: before it, the flag is the default or the previous connection's."""
        await self._ready()
        return self._canonical

    async def rpc(self, method: str, params: dict | None = None, wait: float = 30) -> dict:
        await self._ready()
        request_id = next(self._ids)
        future: asyncio.Future = asyncio.get_running_loop().create_future()
        self._pending[request_id] = future
        clean = {k: v for k, v in (params or {}).items() if v is not None}
        try:
            await self._send(
                {"jsonrpc": "2.0", "id": request_id, "method": method, "params": clean}
            )
            return await asyncio.wait_for(future, wait)
        except TimeoutError as error:
            raise HermesUnavailable(f"{method} timed out") from error
        finally:
            self._pending.pop(request_id, None)

    async def _frame(self, frame: dict) -> None:
        method, frame_id = frame.get("method"), frame.get("id")
        if method == "event":
            await self._event(frame.get("params") or {})
        elif method and frame_id is not None:
            await self._server_request(str(frame_id), method, frame.get("params") or {})
        elif frame_id in self._pending:
            future = self._pending[frame_id]
            if future.done():
                return
            if "error" in frame:
                error = frame["error"] or {}
                message = str(error.get("message") or error)
                data = error.get("data")
                data = data if isinstance(data, dict) else {}
                missing = error.get("code") == _PROFILE_UNAVAILABLE and _NO_SUCH_PROFILE.match(
                    message
                )
                if missing:
                    future.set_exception(HermesProfileMissing(message))
                elif data.get("reason"):
                    future.set_exception(HermesRefused(message, str(data["reason"]), data))
                else:
                    future.set_exception(HermesUnavailable(message))
            else:
                future.set_result(frame.get("result") or {})

    async def _event(self, params: dict) -> None:
        kind = str(params.get("type") or "")
        payload = params.get("payload") or {}
        live_id = str(params.get("session_id") or "")
        if kind == "gateway.ready":
            self._canonical = payload.get("session_authority") is True
            # Replies arrive on this same reader, so the handshake must not block it.
            self._spawn(self._handshake())
        elif kind in ("sessions.changed", "projects.changed", "cron.changed"):
            self.emit_changed(kind.split(".")[0])
        elif kind == "request.cancel":
            self._resolve(str(payload.get("id") or ""))
            self._settle_questions(str(payload.get("id") or ""))
        elif kind == "clarify.settled":
            self._settle_questions(str(payload.get("prompt_id") or ""))
        elif kind == "approval.cancelled":
            wanted = set(payload.get("request_ids") or [])
            for approval_id, (_, request_id) in list(self._approval_live.items()):
                if request_id in wanted:
                    self._resolve(approval_id)
        elif kind in ("approval.request", "clarify.request"):
            self._add_prompt(live_id, payload)
        elif kind == "approval.settled":
            self._resolve(str(payload.get("prompt_id") or ""))
        elif live_id:
            meta = self._meta(live_id)
            events, delta = normalize(meta, kind, payload, iso(self.clock.now()))
            for event in events:
                self.emit_agent(event)
            if delta:
                self.emit_chat(delta)

    def _spawn(self, work: Coroutine[Any, Any, None]) -> None:
        """Runs ``work`` beside the reader, whose replies it may await; ``stop`` cancels it."""
        self._tasks = [task for task in self._tasks if not task.done()]
        self._tasks.append(asyncio.create_task(work))

    async def _handshake(self) -> None:
        self._connected.set()
        try:
            await self.rpc("client.capabilities", {"server_requests": True})
        except HermesUnavailable as error:
            log.warning("hermes capabilities refused: %s", error)

    def _meta(self, live_id: str) -> SessionMeta:
        if live_id not in self._sessions:
            self._sessions[live_id] = SessionMeta(live_id, live_id)
        return self._sessions[live_id]

    async def _server_request(self, request_id: str, method: str, params: dict) -> None:
        if method == "clarify" and self.may_ask() and self._add_questions(request_id, params):
            return
        if method != "approval":
            await self._send(
                {
                    "jsonrpc": "2.0",
                    "id": request_id,
                    "error": {"code": _NOT_SHOWN, "message": "not shown by Sunny OS"},
                }
            )
            return
        self._add_approval(request_id, params)

    def _add_approval(self, approval_id: str, params: dict) -> None:
        live_id = str(params.get("session_id") or "")
        meta = self._meta(live_id)
        command = str(params.get("command") or params.get("path") or params.get("host") or "")
        item = ApprovalItem(
            id=approval_id,
            session_id=meta.stored_id,
            session_title=meta.title or "session",
            project=meta.project,
            command=command,
            description=str(params.get("description") or params.get("risk") or ""),
            choices=[str(c) for c in params.get("choices") or CHOICES],
            created_at=iso(self.clock.now()),
        )
        fresh = approval_id not in self._approvals
        self._approvals[approval_id] = item
        self._approval_live[approval_id] = (live_id, str(params.get("request_id") or ""))
        if fresh:
            self.emit_agent(
                agent_event(
                    meta, item.created_at, "approval", command or "approval needed", ref=approval_id
                )
            )
            self.emit_changed("approvals")

    def _add_prompt(self, live_id: str, prompt: dict) -> None:
        """A gateway prompt, from an event or a snapshot. An approval becomes a card keyed by its
        prompt id, and a clarifying question one the owner can answer. With nobody there to
        answer it is skipped at once."""
        prompt_id = str(prompt.get("prompt_id") or "")
        if not prompt_id or not live_id:
            return
        generation = prompt.get("execution_generation")
        if prompt.get("kind") == "clarify":
            if not isinstance(generation, int):
                return
            if self.may_ask() and prompt.get("question"):
                self._add_question(_Asked(prompt_id, live_id, "", generation), prompt)
            else:
                self._spawn(self._skip_clarify(live_id, prompt_id, generation))
            return
        if prompt.get("kind") != "approval":
            return
        if isinstance(generation, int):
            self._approval_generation[prompt_id] = generation
        self._add_approval(prompt_id, {**prompt, "session_id": live_id, "request_id": prompt_id})

    def _open_prompts(self, live_id: str, snapshot: dict) -> set[str]:
        """Adds the approval cards a session snapshot lists as open; returns their ids."""
        found: set[str] = set()
        if self._canonical:
            for prompt in snapshot.get("prompts") or []:
                if not isinstance(prompt, dict):
                    continue
                if prompt.get("kind") in ("approval", "clarify"):
                    found.add(str(prompt.get("prompt_id") or ""))
                self._add_prompt(live_id, prompt)
            return found - {""}
        for request in snapshot.get("open_requests") or []:
            if request.get("method") == "approval":
                found.add(str(request["id"]))
                self._add_approval(str(request["id"]), request.get("params") or {})
            elif request.get("method") == "clarify" and self.may_ask():
                found.add(str(request["id"]))
                self._add_questions(str(request["id"]), request.get("params") or {})
        return found

    # ── questions ─────────────────────────────────────────────────────────────

    def _add_questions(self, request_id: str, params: dict) -> bool:
        """The questions of one 0.23 request. Says whether there was any to show."""
        live_id = str(params.get("session_id") or "")
        rows = [q for q in _rows(params, "questions") if q.get("qid") and q.get("question")]
        for row in rows:
            self._add_question(_Asked(request_id, live_id, str(row["qid"]), None), row)
        return bool(rows)

    def _add_question(self, asked: _Asked, row: dict) -> None:
        if asked.key in self._questions or asked.key in self._question_from:
            return
        meta = self._meta(asked.live_id)
        choices = [str(c) for c in row.get("choices") or []]
        item = QuestionItem(
            id=asked.key,
            session_id=meta.stored_id,
            session_title=meta.title or "session",
            project=meta.project,
            question=str(row["question"]),
            choices=choices,
            multi=bool(row.get("multi_select")) and len(choices) > 1,
            created_at=iso(self.clock.now()),
        )
        self._questions[asked.key] = item
        self._question_from[asked.key] = asked
        self.emit_question(item)
        self.emit_changed("questions")

    def _settle_questions(self, request_id: str) -> None:
        """Takes away every question of a request that was answered, skipped or ran out of time."""
        gone = [k for k, asked in self._question_from.items() if asked.request_id == request_id]
        for key in gone:
            self._question_from.pop(key, None)
            self._questions.pop(key, None)
        if gone:
            self.emit_changed("questions")

    def _resolve(self, approval_id: str) -> None:
        self._approval_generation.pop(approval_id, None)
        item = self._approvals.pop(approval_id, None)
        live = self._approval_live.pop(approval_id, None)
        if item and live:
            self.emit_agent(
                agent_event(
                    self._meta(live[0]),
                    iso(self.clock.now()),
                    "approval_resolved",
                    "approval resolved",
                    ref=approval_id,
                )
            )
            self.emit_changed("approvals")

    async def _watch_loop(self) -> None:
        """Attach to sessions started elsewhere. Activation adds a viewer, it displaces nobody."""
        watched: set[str] = set()
        generation: Any = None
        while True:
            await asyncio.sleep(5)
            if not self._connected.is_set():
                continue
            if generation is not self._ws:
                generation, watched = self._ws, set()
            # Project names are decoration; failing to read them must not stop the watch.
            try:
                await self._refresh_project_index()
            except HermesUnavailable as error:
                log.info("hermes project index: %s", error)
            try:
                await self._watch_pass(watched)
            except HermesUnavailable as error:
                log.info("hermes session watch: %s", error)

    async def _watch_pass(self, watched: set[str]) -> None:
        # Taken before asking Hermes: an approval that arrives meanwhile is newer than the answer.
        known = dict(self._approval_live)
        asking = dict(self._question_from)
        sessions = set(self._sessions)
        result = await self.rpc("session.active_list", {})
        for row in _rows(result, "sessions"):
            live_id = str(row.get("id") or "")
            if not live_id:
                continue
            meta = self._meta(live_id)
            meta.stored_id = str(row.get("session_key") or live_id)
            meta.title = str(row.get("title") or row.get("preview") or "")
            meta.status = str(row.get("status") or "idle")
            if meta.stored_id in self._project_of:
                meta.project_id, meta.project = self._project_of[meta.stored_id]
            waiting = {key for key, (owner, _) in known.items() if owner == live_id}
            # The 0.23 dashboard does not say when another client answers, so a session with a
            # card is re-read there. A gateway retires cards itself with ``approval.settled``.
            asked = {a.request_id for a in asking.values() if a.live_id == live_id}
            if live_id not in watched or ((waiting or asked) and not self._canonical):
                # Either verb adds this connection as one more viewer; it displaces nobody.
                verb = "session.resume" if self._canonical else "session.activate"
                try:
                    snapshot = await self.rpc(verb, {"session_id": live_id, "omit_messages": True})
                except HermesRefused as error:
                    # A session this connection may not open: no cards from it, and the
                    # sessions after it are still watched. Not asked again on this connection.
                    log.info("hermes session not attached: %s", error.reason)
                    watched.add(live_id)
                    continue
                watched.add(live_id)
                still_open = self._open_prompts(live_id, snapshot)
                for approval_id in waiting - still_open:
                    self._resolve(approval_id)
                for request_id in asked - still_open:
                    self._settle_questions(request_id)
        live = {str(r.get("id")) for r in _rows(result, "sessions")}
        for approval_id, (owner, _) in known.items():
            if owner and owner not in live:
                self._resolve(approval_id)
        for waiting_for in asking.values():
            if waiting_for.live_id and waiting_for.live_id not in live:
                self._settle_questions(waiting_for.request_id)
        for gone in sessions - live:
            self._sessions.pop(gone, None)
            watched.discard(gone)

    async def _refresh_project_index(self) -> None:
        if self._project_of and next(self._ids) % 12:
            return
        index: dict[str, tuple[str, str]] = {}
        for profile in self.profiles:
            try:
                result = await self.rpc("projects.tree", {"profile": profile, "preview_limit": 0})
            except HermesProfileMissing:
                self._skip_profile(profile)
                continue
            for node in _rows(result, "projects"):
                if node.get("isNoProject"):
                    continue
                for session_id in node.get("sessionIds") or []:
                    index[str(session_id)] = (str(node["id"]), str(node.get("label") or node["id"]))
        self._project_of = index

    def _skip_profile(self, profile: str) -> None:
        if profile not in self._missing:
            self._missing.add(profile)
            log.warning("hermes has no profile %r; skipping it", profile)

    # ── reads ─────────────────────────────────────────────────────────────────

    async def _get(self, endpoint: str, /, **params: Any) -> Any:
        try:
            response = await self.http.get(
                endpoint, params={k: v for k, v in params.items() if v is not None}
            )
            if response.status_code == 404 and params.get("profile"):
                body = response.json()
                detail = str(body.get("detail")) if isinstance(body, dict) else ""
                if _NO_SUCH_PROFILE.match(detail):
                    raise HermesProfileMissing(detail)
            if response.status_code == 404:
                raise HermesNotFound(f"GET {endpoint} failed: not found")
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise HermesUnavailable(f"GET {endpoint} failed: {type(error).__name__}") from error

    async def status(self) -> Status:
        started = time.perf_counter()
        body = await self._get("/api/status")
        latency = int((time.perf_counter() - started) * 1000)
        version = body.get("version") if isinstance(body, dict) else None
        return Status(str(version) if version else None, latency)

    async def system_stats(self) -> dict:
        body = await self._get("/api/system/stats")
        return body if isinstance(body, dict) else {}

    async def live_sessions(self) -> list[LiveSession]:
        if not self._connected.is_set():
            raise HermesUnavailable("not connected to Hermes")
        return [
            LiveSession(
                id=m.stored_id,
                title=m.title or "session",
                project=m.project,
                profile=m.profile,
                status=m.status,
                tool=m.tool,
                tool_started_at=m.tool_started_at,
            )
            for m in self._sessions.values()
        ]

    async def approvals(self) -> list[ApprovalItem]:
        if not self._connected.is_set():
            raise HermesUnavailable("not connected to Hermes")
        return list(self._approvals.values())

    async def respond_approval(self, approval_id: str, choice: str) -> None:
        if approval_id not in self._approvals:
            raise KeyError(approval_id)
        if approval_id in self._approval_generation:
            # A gateway's card is answered by name and turn, not on a request frame.
            live_id, prompt_id = self._approval_live[approval_id]
            params = {
                "session_id": live_id,
                "execution_generation": self._approval_generation[approval_id],
                "prompt_id": prompt_id,
                "choice": choice,
            }
            await self.rpc("approval.respond", params)
        else:
            await self._send({"jsonrpc": "2.0", "id": approval_id, "result": {"choice": choice}})
        self._resolve(approval_id)

    async def questions(self) -> list[QuestionItem]:
        if not self._connected.is_set():
            raise HermesUnavailable("not connected to Hermes")
        return list(self._questions.values())

    async def answer_question(self, question_id: str, answers: list[str]) -> None:
        item, asked = self._questions.get(question_id), self._question_from.get(question_id)
        if not item or not asked:
            raise KeyError(question_id)
        words = [a for a in answers if a]
        # Several picks travel as a JSON list of their labels, one answer as its own words.
        answer = json.dumps(words, ensure_ascii=False) if item.multi and words else "".join(words)
        if asked.generation is not None:
            params = {
                "session_id": asked.live_id,
                "execution_generation": asked.generation,
                "prompt_id": asked.request_id,
                "answer": answer,
            }
            await self.rpc("clarify.respond", params)
            self._settle_questions(asked.request_id)
            return
        # A 0.23 request is answered whole, so the first answers wait for the last.
        together = [a for a in self._question_from.values() if a.request_id == asked.request_id]
        if any(not a.answered for a in together if a is not asked):
            asked.answer, asked.answered = answer or None, True
            self._questions.pop(question_id)
            self.emit_changed("questions")
        else:
            # The last card stays until the reply is sent, so a lost connection can be tried again.
            given = {a.qid: a.answer for a in together} | {asked.qid: answer or None}
            result: dict[str, Any] = {"answers": given, "outcome": "submitted"}
            if not any(given.values()):
                result = {"outcome": "cancelled"}
            await self._send({"jsonrpc": "2.0", "id": asked.request_id, "result": result})
            self._settle_questions(asked.request_id)

    async def _skip_clarify(self, live_id: str, prompt_id: str, generation: int) -> None:
        """An empty answer is the gateway's skip: the turn goes on instead of waiting out the
        clarify timeout, as a dashboard's clarify request does when Sunny refuses it."""
        params = {
            "session_id": live_id,
            "execution_generation": generation,
            "prompt_id": prompt_id,
            "answer": "",
        }
        try:
            await self.rpc("clarify.respond", params)
        except HermesUnavailable as error:
            log.warning("hermes kept a clarifying question open: %s", error)

    # ── subagents ─────────────────────────────────────────────────────────────

    async def subagents(self) -> SubagentsData:
        return (await self._roster())[0]

    async def _roster(self) -> tuple[SubagentsData, dict[str, str]]:
        """Every running child, and the live session that may control each one."""
        status = await self.rpc("delegation.status", {})
        found = {str(r["subagent_id"]): r for r in _rows(status, "active") if r.get("subagent_id")}
        sessions = [live_id for live_id in self._sessions if live_id] if found else []
        listed = await asyncio.gather(
            *(self.rpc("subagent.list", {"session_id": live_id}) for live_id in sessions),
            return_exceptions=True,
        )
        owners: dict[str, str] = {}
        for live_id, result in zip(sessions, listed, strict=True):
            if isinstance(result, HermesUnavailable):
                continue  # the session ended, or belongs to another connection
            if isinstance(result, BaseException):
                raise result
            for row in _rows(result, "subagents"):
                key = str(row.get("subagent_id") or "")
                if key:
                    found[key] = {**found.get(key, {}), **row}
                    owners[key] = live_id
        children = []
        for key, row in found.items():
            meta = self._sessions.get(owners.get(key, ""))
            children.append(
                Subagent(
                    id=key,
                    session_id=meta.stored_id if meta else None,
                    session_title=(meta.title or "session") if meta else None,
                    parent_id=row.get("parent_id"),
                    depth=int(row.get("depth") or 0),
                    goal=clip(str(row.get("goal") or ""), 300),
                    model=row.get("model"),
                    status=str(row.get("status") or "running"),
                    tool_count=int(row.get("tool_count") or 0),
                    last_tool=row.get("last_tool"),
                    started_at=_when(row.get("started_at")),
                    controllable=key in owners,
                    can_redirect=key in owners and bool(row.get("accepting_steer")),
                )
            )
        children.sort(key=lambda c: (c.started_at or "", c.id))
        data = SubagentsData(
            subagents=children,
            paused=bool(status.get("paused")),
            max_concurrent=int(status.get("max_concurrent_children") or 0),
            max_depth=int(status.get("max_spawn_depth") or 0),
        )
        return data, owners

    async def _owned(self, subagent_id: str) -> dict:
        owners = (await self._roster())[1]
        if subagent_id not in owners:
            raise KeyError(subagent_id)
        return {"session_id": owners[subagent_id], "subagent_id": subagent_id}

    async def subagent_output(self, subagent_id: str) -> SubagentOutput:
        result = await self.rpc("subagent.tail", await self._owned(subagent_id))
        return SubagentOutput(
            available=bool(result.get("available")),
            text=str(result.get("text") or ""),
            truncated=bool(result.get("truncated")),
        )

    async def stop_subagent(self, subagent_id: str) -> None:
        result = await self.rpc("subagent.interrupt", await self._owned(subagent_id))
        if not result.get("found"):
            raise KeyError(subagent_id)

    async def redirect_subagent(self, subagent_id: str, text: str) -> str:
        params = {**await self._owned(subagent_id), "text": text}
        result = await self.rpc("subagent.steer", params)
        return "queued" if result.get("status") == "queued" else "rejected"

    async def pause_delegation(self, paused: bool) -> bool:
        result = await self.rpc("delegation.pause", {"paused": paused})
        return bool(result.get("paused"))

    async def projects(self, profile: str) -> list[ProjectSummary]:
        try:
            result = await self.rpc("projects.tree", {"profile": profile, "preview_limit": 0})
        except HermesProfileMissing:
            self._skip_profile(profile)
            return []
        return [
            self._project_summary(profile, node)
            for node in _rows(result, "projects")
            if not node.get("isNoProject")
        ]

    @staticmethod
    def _project_summary(profile: str, node: dict) -> ProjectSummary:
        return ProjectSummary(
            id=str(node.get("id")),
            name=str(node.get("label") or node.get("id")),
            profile=profile,
            path=node.get("path"),
            session_count=int(node.get("sessionCount") or 0),
            last_active=_when(node.get("lastActive")),
            cost_usd=float(node.get("totalCostUsd") or 0),
        )

    @staticmethod
    def _chat_row(profile: str, row: dict) -> ChatRow:
        return ChatRow(
            id=str(row.get("id") or row.get("session_id")),
            profile=str(row.get("profile") or profile),
            title=str(row.get("title") or "Untitled"),
            preview=clip(str(row.get("preview") or row.get("snippet") or ""), 140),
            last_active=_when(row.get("last_active") or row.get("started_at")),
            message_count=int(row.get("message_count") or 0),
            pinned=bool(row.get("pinned")),
            source=str(row.get("source") or ""),
            cwd=str(row["cwd"]) if row.get("cwd") else None,
        )

    async def project(self, profile: str, project_id: str) -> ProjectDetail:
        result = await self.rpc(
            "projects.project_sessions", {"profile": profile, "project_id": project_id}
        )
        node = result.get("project")
        if not node:
            raise KeyError(project_id)
        sessions: list[ChatRow] = []
        lanes: list[Worktree] = []
        for repo in node.get("repos") or []:
            for lane in repo.get("groups") or []:
                rows = [self._chat_row(profile, s) for s in lane.get("sessions") or []]
                sessions.extend(rows)
                lanes.append(
                    Worktree(
                        path=str(lane.get("path") or repo.get("path") or ""),
                        branch=lane.get("label"),
                        main=bool(lane.get("isMain")),
                        sessions=[r.title for r in rows],
                    )
                )
        detail = ProjectDetail(
            project=self._project_summary(profile, node), sessions=sessions, worktrees=lanes
        )
        path = node.get("path")
        if path:
            await self._project_files(detail, str(path))
        try:
            board = await self._get("/api/plugins/kanban/board")
            detail.board = [
                BoardColumn(
                    name=str(c.get("name")),
                    cards=[str(t.get("title") or t.get("id")) for t in c.get("tasks") or []],
                )
                for c in _rows(board, "columns")
            ] or None
        except HermesUnavailable:
            detail.unavailable.append("board")
        return detail

    async def _project_files(self, detail: ProjectDetail, path: str) -> None:
        try:
            body = await self._get("/api/git/status", path=path)
            if isinstance(body, dict) and "branch" in body:
                detail.git = GitStatus(
                    branch=body.get("branch"),
                    ahead=int(body.get("ahead") or 0),
                    behind=int(body.get("behind") or 0),
                    added=int(body.get("added") or 0),
                    removed=int(body.get("removed") or 0),
                    files=[
                        GitFile(path=str(f.get("path")), status=_git_letter(f))
                        for f in _rows(body, "files")
                    ],
                )
        except HermesUnavailable:
            detail.unavailable.append("git")
        try:
            body = await self._get("/api/fs/read-text", path=f"{path.rstrip('/')}/AGENTS.md")
            if isinstance(body, dict) and not body.get("binary"):
                detail.agents_md = str(body.get("text") or "") or None
        except HermesUnavailable:
            detail.unavailable.append("AGENTS.md")

    async def chats(self, profile: str | None, query: str, limit: int, offset: int) -> ChatList:
        profiles = [profile] if profile else self.profiles
        rows: list[ChatRow] = []
        total = 0
        for name in profiles:
            try:
                if query:
                    body = await self._get(
                        "/api/sessions/search", q=query, profile=name, limit=limit
                    )
                    found = [self._chat_row(name, r) for r in _rows(body, "results")]
                    total += len(found)
                else:
                    body = await self._get(
                        "/api/sessions",
                        profile=name,
                        limit=min(limit + offset, 100),
                        order="recent",
                    )
                    found = [self._chat_row(name, r) for r in _rows(body, "sessions")]
                    total += int(body.get("total") or len(found)) if isinstance(body, dict) else 0
            except HermesProfileMissing:
                self._skip_profile(name)
                continue
            # Chats are the sessions that belong to no project.
            rows.extend(r for r in found if r.id not in self._project_of)
        rows.sort(key=lambda r: (r.pinned, r.last_active or ""), reverse=True)
        return ChatList(chats=rows[offset : offset + limit], total=total)

    async def thread(self, profile: str, chat_id: str) -> ChatThread:
        safe = quote(chat_id, safe="")
        try:
            info = await self._get(f"/api/sessions/{safe}", profile=profile)
        except HermesNotFound:
            # Hermes stores a new chat only once it has a message. Until then it is only live.
            draft = self._live_meta(chat_id)
            if draft is None:
                raise KeyError(chat_id) from None
            row = {"id": chat_id, "title": draft.title, "source": "sunny-os"}
            return ChatThread(
                chat=self._chat_row(profile, row),
                messages=[],
                running=draft.status in ("working", "streaming", "waiting"),
                live_id=draft.live_id,
            )
        body = await self._get(
            f"/api/sessions/{safe}/messages", profile=profile, inline_images="false"
        )
        messages: list[ChatMessage] = []
        for index, row in enumerate(_rows(body, "messages")):
            role = str(row.get("role") or "system")
            if role not in ("user", "assistant", "tool", "system"):
                role = "system"
            if row.get("display_kind") == "hidden":
                continue
            content = row.get("content")
            shown = row.get("display_content")
            if isinstance(shown, str):
                content = shown
            text = row.get("text") or (content if isinstance(content, str) else "")
            tool = None
            if role == "tool":
                tool = ToolCall(
                    id=str(row.get("tool_call_id") or index),
                    name=str(row.get("tool_name") or row.get("name") or "tool"),
                    context=clip(str(row.get("context") or ""), 200),
                    summary=clip(str(text or ""), 400),
                )
                text = ""
            elif not text:
                continue
            messages.append(
                ChatMessage(
                    id=str(row.get("id") or row.get("row_id") or index),
                    role=role,  # type: ignore[arg-type]
                    text=str(text),
                    tool=tool,
                    ts=_when(row.get("timestamp")),
                )
            )
        live = self._live_meta(chat_id)
        return ChatThread(
            chat=self._chat_row(
                profile, {**(info if isinstance(info, dict) else {}), "id": chat_id}
            ),
            messages=messages,
            running=bool(live and live.status in ("working", "streaming", "waiting")),
            live_id=live.live_id if live else None,
            model=str(info.get("model") or "") if isinstance(info, dict) else "",
        )

    # ── writes ────────────────────────────────────────────────────────────────

    async def create_session(
        self,
        profile: str,
        cwd: str | None,
        title: str | None,
        request_id: str,
        parent_id: str | None = None,
    ) -> SessionCreated:
        if await self._gateway():
            return await self._create_on_gateway(profile, cwd, title, request_id)
        # Hermes refuses unknown or empty extras, so a parent is named only when there is one.
        linked = {"parent_session_id": parent_id} if parent_id else {}
        result = await self.rpc(
            "session.create",
            {
                **linked,
                "profile": profile,
                "cwd": cwd,
                "cwd_explicit": True if cwd else None,
                "title": title,
                "source": "sunny-os",
                "idempotency_key": request_id,
            },
        )
        live_id, stored = str(result["session_id"]), str(result["stored_session_id"])
        self._sessions[live_id] = SessionMeta(live_id, stored, profile, title or "")
        return SessionCreated(id=stored, live_id=live_id)

    async def _create_on_gateway(
        self, profile: str, cwd: str | None, title: str | None, request_id: str
    ) -> SessionCreated:
        # A gateway takes no parent link (Sunny OS keeps split links itself), and a titled create
        # there reopens any chat that already holds the title. So the chat is made bare, then named.
        result = await self.rpc(
            "session.create",
            {
                "profile": profile,
                "cwd": cwd,
                "cwd_explicit": True if cwd else None,
                "source": "gui",
                "request_id": request_id,
            },
        )
        live_id, stored = str(result["session_id"]), str(result["stored_session_id"])
        meta = self._sessions[live_id] = SessionMeta(live_id, stored, profile)
        if title:
            try:
                await self._mutate(profile, stored, "rename", {"title": title}, snapshot=result)
                meta.title = title
            except HermesUnavailable as error:
                # The chat exists either way; Hermes titles it after the first reply.
                log.warning("hermes kept a new chat untitled: %s", error)
        return SessionCreated(id=stored, live_id=live_id)

    async def _attach(self, profile: str, chat_id: str) -> tuple[str, dict]:
        """Resumes a chat on this connection as one more viewer: its live id and snapshot."""
        gateway = await self._gateway()
        if gateway:
            params = {"session_id": chat_id, "profile": profile, "omit_messages": True}
        else:
            params = {"session_id": chat_id, "profile": profile, "inline_images": False}
        result = await self.rpc("session.resume", params, wait=60)
        live_id = str(result["session_id"])
        meta = self._meta(live_id)
        meta.stored_id, meta.profile = chat_id, profile
        if gateway:
            self._open_prompts(live_id, result)
        return live_id, result

    async def _mutate(
        self,
        profile: str,
        chat_id: str,
        operation: str,
        payload: dict,
        *,
        generation: bool = False,
        snapshot: dict | None = None,
    ) -> dict:
        """A gateway's revision-fenced ``session.mutate``. A refusal for a stale fence carries the
        fresh one, so that refusal is retried once with it."""
        if snapshot is None:
            _, snapshot = await self._attach(profile, chat_id)
        params: dict[str, Any] = {
            "session_id": str(snapshot["session_id"]),
            "request_id": str(uuid.uuid4()),
            "operation": operation,
            "payload": payload,
            "expected_revision": snapshot.get("revision"),
        }
        if generation:
            params["expected_generation"] = snapshot.get("execution_generation")
        try:
            return await self.rpc("session.mutate", params, wait=60)
        except HermesRefused as error:
            fresh = {
                fence: error.data[key]
                for fence, key in _FENCES.items()
                if fence in params and isinstance(error.data.get(key), int)
            }
            if error.reason not in ("revision_conflict", "stale_generation") or not fresh:
                raise
            retry = {**params, **fresh, "request_id": str(uuid.uuid4())}
            return await self.rpc("session.mutate", retry, wait=60)

    async def running_chats(self, chat_ids: set[str]) -> set[str]:
        busy = ("working", "streaming", "waiting")
        return {m.stored_id for m in self._sessions.values() if m.status in busy} & chat_ids

    def _live_meta(self, chat_id: str) -> SessionMeta | None:
        return next((m for m in self._sessions.values() if m.stored_id == chat_id), None)

    async def _live(self, profile: str, chat_id: str) -> str:
        if meta := self._live_meta(chat_id):
            return meta.live_id
        return (await self._attach(profile, chat_id))[0]

    async def submit(self, profile: str, chat_id: str, text: str) -> tuple[str, str]:
        gateway = await self._gateway()
        live_id = await self._live(profile, chat_id)
        params = {"session_id": live_id, "text": text}
        if gateway:
            # The gateway's idempotency key: a resent frame is admitted once.
            params["submission_id"] = str(uuid.uuid4())
        result = await self.rpc("prompt.submit", params)
        status = str(result.get("status") or "streaming")
        return live_id, _RECEIPT_STATUS.get(status, status)

    async def interrupt(self, profile: str, chat_id: str) -> None:
        if not await self._gateway():
            live_id = await self._live(profile, chat_id)
            await self.rpc("session.interrupt", {"session_id": live_id})
            return
        # A gateway stops one named turn, so the current one is read first.
        live_id, snapshot = await self._attach(profile, chat_id)
        if not snapshot.get("running"):
            return
        params = {
            "session_id": live_id,
            "execution_generation": snapshot.get("execution_generation"),
        }
        try:
            await self.rpc("session.interrupt", params)
        except HermesRefused as error:
            if error.reason != "stale_generation":
                raise  # a stale turn has already ended, which is what Stop asked for

    async def update_chat(
        self, profile: str, chat_id: str, title: str | None, pinned: bool | None
    ) -> None:
        safe = quote(chat_id, safe="")
        # Hermes refuses a write that does not name the revision it was made against.
        snapshot = await self._get(f"/api/sessions/{safe}/mutation-snapshot", profile=profile)
        if not isinstance(snapshot, dict) or "runtime_revision" not in snapshot:
            raise HermesUnavailable("session update failed: no revision from Hermes")
        if snapshot.get("exists") is False:
            await self._update_draft(profile, chat_id, title, pinned)
            return
        body: dict[str, Any] = {
            "profile": profile,
            "request_id": str(uuid.uuid4()),
            "expected_revision": snapshot["runtime_revision"],
        }
        if title is not None:
            body["title"] = title
        if pinned is not None:
            body["pinned"] = pinned
        try:
            response = await self.http.patch(f"/api/sessions/{safe}", json=body)
            response.raise_for_status()
        except httpx.HTTPStatusError as error:
            reason = _refusal(error.response)
            raise HermesUnavailable(f"session update failed: {reason}") from error
        except httpx.HTTPError as error:
            raise HermesUnavailable(f"session update failed: {type(error).__name__}") from error

    async def _update_draft(
        self, profile: str, chat_id: str, title: str | None, pinned: bool | None
    ) -> None:
        """A chat with no message has no stored row: only its live title can be set."""
        meta = self._live_meta(chat_id)
        if meta is None:
            raise KeyError(chat_id)
        if pinned is not None:
            raise HermesUnavailable("send a message before pinning this chat")
        if title is not None:
            if await self._gateway():
                await self._mutate(profile, chat_id, "rename", {"title": title})
            else:
                await self.rpc("session.title", {"session_id": meta.live_id, "title": title})
            meta.title = title

    async def move_chat(self, profile: str, chat_id: str, cwd: str) -> None:
        if await self._gateway():
            # Refused mid-turn (``session_busy``): the move rewrites the session's policy.
            await self._mutate(profile, chat_id, "workspace", {"cwd": cwd}, generation=True)
        else:
            await self.rpc(
                "session.workspace.move", {"session_key": chat_id, "cwd": cwd, "profile": profile}
            )
        self._project_of = {}

    async def workspaces(self, profile: str) -> Workspaces:
        body = await self._get("/api/chat/workspaces", profile=profile)
        items: dict[str, str] = {}
        for repo in _rows(body, "repos"):
            if repo.get("root"):
                items[str(repo["root"])] = str(repo.get("label") or repo["root"])
        for project in _rows(body, "projects"):
            path = project.get("primary_path") or project.get("path")
            if path:
                items[str(path)] = str(project.get("name") or project.get("label") or path)
        return Workspaces(
            default_cwd=str(body.get("default_cwd") or ""),
            items=[Workspace(name=n, path=p) for p, n in items.items()],
        )

    async def files(self, path: str) -> FileList:
        if not path:
            path = (await self.workspaces(self.profiles[0])).default_cwd or "."
        body = await self._get("/api/fs/list", path=path)
        entries = [
            FileEntry(
                name=str(e.get("name")),
                path=str(e.get("path") or f"{path.rstrip('/')}/{e.get('name')}"),
                directory=bool(
                    e.get("isDirectory") or e.get("is_dir") or e.get("type") == "directory"
                ),
            )
            for e in _rows(body, "entries")
        ]
        return FileList(path=path, entries=entries)

    async def model_options(self, profile: str, refresh: bool = False) -> ModelOptions:
        body = await self._get(
            "/api/model/options", profile=profile, refresh="true" if refresh else None
        )
        if not isinstance(body, dict):
            raise HermesUnavailable("the model list was not understood")
        providers = []
        for row in _rows(body, "providers"):
            models = [str(m) for m in row.get("models") or [] if isinstance(m, str) and m]
            if row.get("slug") and models:
                providers.append(
                    ModelProvider(
                        slug=str(row["slug"]),
                        name=str(row.get("name") or row["slug"]),
                        models=models,
                        current=bool(row.get("is_current")),
                    )
                )
        return ModelOptions(
            providers=providers,
            model=str(body.get("model") or ""),
            provider=str(body.get("provider") or ""),
        )

    async def set_default_model(self, choice: ModelChoice) -> ModelResult:
        try:
            response = await self.http.post(
                "/api/model/set",
                json={
                    "scope": "main",
                    "provider": choice.provider,
                    "model": choice.model,
                    "profile": choice.profile,
                    "confirm_expensive_model": choice.confirm,
                },
            )
            response.raise_for_status()
            body = response.json()
        except (httpx.HTTPError, ValueError) as error:
            raise HermesUnavailable(f"saving the model failed: {type(error).__name__}") from error
        if body.get("confirm_required"):
            return ModelResult(applied=False, confirm_message=str(body.get("confirm_message")))
        if body.get("ok") is False:
            raise HermesUnavailable("Hermes did not save the model")
        return ModelResult(applied=True)

    async def set_chat_model(self, chat_id: str, choice: ModelChoice) -> ModelResult:
        if await self._gateway():
            return await self._set_model_on_gateway(chat_id, choice)
        live_id = await self._live(choice.profile, chat_id)
        result = await self.rpc(
            "config.set",
            {
                "session_id": live_id,
                "key": "model",
                # --session: without it Hermes may save the pick as the profile's default.
                "value": f"{choice.model} --provider {choice.provider} --session",
                "confirm_expensive_model": choice.confirm,
            },
            wait=60,
        )
        if result.get("confirm_required"):
            return ModelResult(applied=False, confirm_message=str(result.get("confirm_message")))
        return ModelResult(
            applied=True,
            warning=str(result.get("warning") or ""),
            deferred=bool(result.get("deferred")),
        )

    async def _set_model_on_gateway(self, chat_id: str, choice: ModelChoice) -> ModelResult:
        # A guarded model (price, data policy, context) is refused with a one-time token bound to
        # this target and revision; sending it back is the yes. Refused mid-turn (``session_busy``).
        payload = {"model": choice.model, "provider": choice.provider}
        _, snapshot = await self._attach(choice.profile, chat_id)
        result = await self._mutate(
            choice.profile, chat_id, "model", payload, generation=True, snapshot=snapshot
        )
        if result.get("confirm_required") and choice.confirm and result.get("confirm"):
            confirmed = {**payload, "confirm": str(result["confirm"])}
            result = await self._mutate(
                choice.profile, chat_id, "model", confirmed, generation=True, snapshot=snapshot
            )
        if result.get("confirm_required"):
            message = str(result.get("confirm_message") or "Hermes asks to confirm this model")
            return ModelResult(applied=False, confirm_message=message)
        return ModelResult(applied=True, warning=str(result.get("note") or ""))

    async def notes(self) -> NotesRead:
        homes = {
            str(row.get("name")): str(row.get("path") or "")
            for row in _rows(await self._get("/api/profiles"), "profiles")
        }
        read = NotesRead()
        gate = asyncio.Semaphore(4)

        async def one(
            profile: str, parts: tuple[str, ...], endpoint: str, key: str, query: dict[str, str]
        ) -> None:
            try:
                async with gate:
                    body = await self._get(endpoint, **query)
            except HermesNotFound:
                return  # a profile need not have this file
            except HermesUnavailable:
                read.failed.append("/".join((profile, *parts)))
                return
            text = body.get(key) if isinstance(body, dict) else None
            if isinstance(text, str) and text.strip() and not body.get("binary"):
                read.notes.append(Note(profile, parts, text))

        for profile in self.profiles:
            home = homes.get(profile, "").rstrip("/")
            if profile not in homes:
                continue
            soul = f"/api/profiles/{quote(profile, safe='')}/soul"
            wanted = [one(profile, ("SOUL",), soul, "content", {})]
            if home:
                wanted += [
                    one(
                        profile,
                        (name,),
                        "/api/fs/read-text",
                        "text",
                        {"path": f"{home}/memories/{name}.md"},
                    )
                    for name in ("MEMORY", "USER")
                ]
            try:
                skills = await self._get("/api/skills", profile=profile)
                if not isinstance(skills, list):
                    raise HermesUnavailable("the skills list was not a list")
            except HermesUnavailable:
                read.failed.append(f"{profile}/Skills")
                skills = []
            wanted += [
                one(
                    profile,
                    ("Skills", str(skill["name"])),
                    "/api/skills/content",
                    "content",
                    {"name": str(skill["name"]), "profile": profile},
                )
                for skill in skills
                if isinstance(skill, dict) and skill.get("name")
            ]
            await asyncio.gather(*wanted)
        return read

    async def save_skill(self, profile: str, name: str, content: str, marker: str) -> None:
        body = {"name": name, "content": content, "profile": profile}
        try:
            found = await self._get("/api/skills/content", name=name, profile=profile)
        except HermesNotFound:
            request = self.http.post("/api/skills", json=body)
        else:
            current = str(found.get("content") or "") if isinstance(found, dict) else ""
            if marker not in current:
                raise HermesUnavailable(f"Hermes already has another skill named {name}")
            if current == content:
                return
            request = self.http.put("/api/skills/content", json=body)
        try:
            response = await request
            response.raise_for_status()
        except httpx.HTTPStatusError as error:
            # 400 says which rule or safety scan refused the text.
            status = error.response.status_code
            raise HermesUnavailable(f"Hermes refused the {name} skill ({status})") from error
        except httpx.HTTPError as error:
            raise HermesUnavailable(f"saving a skill failed: {type(error).__name__}") from error

    async def usage(self, days: int) -> Usage:
        usage = Usage()
        merged: dict[str, UsageDay] = {}
        for profile in self.profiles:
            try:
                body = await self._get("/api/analytics/usage", days=days, profile=profile)
            except HermesProfileMissing:
                self._skip_profile(profile)
                continue
            for row in _rows(body, "daily"):
                day = str(row.get("day"))
                entry = merged.setdefault(day, UsageDay(day, 0, 0.0, 0))
                entry.tokens += int(row.get("input_tokens") or 0) + int(
                    row.get("output_tokens") or 0
                )
                entry.cost_usd += float(row.get("actual_cost") or row.get("estimated_cost") or 0)
                entry.sessions += int(row.get("sessions") or 0)
            for tool in _rows(body.get("tools") if isinstance(body, dict) else None, "tools"):
                usage.tool_calls += int(tool.get("count") or 0)
        usage.days = [merged[d] for d in sorted(merged)]
        return usage

    async def scheduled(self) -> list[ScheduledJob]:
        body = await self._get("/api/cron/jobs")
        jobs = []
        for row in _rows(body, "jobs"):
            run_at = _when(row.get("next_run_at") or row.get("next_run"))
            if run_at:
                jobs.append(
                    ScheduledJob(
                        str(row.get("id")),
                        str(row.get("name") or "job"),
                        run_at,
                        last_run_at=str(row.get("last_run_at") or "") or None,
                        last_failed=row.get("last_status") == "error",
                    )
                )
        return jobs

    async def oneshot(self, instructions: str, text: str, max_tokens: int = 800) -> str:
        result = await self.rpc(
            "llm.oneshot",
            {
                "instructions": instructions,
                "input": text,
                "max_tokens": max_tokens,
                "temperature": 0.2,
            },
            wait=90,
        )
        return str(result.get("text") or "")
