"""Hermes gateway events -> Parhelion AgentEvents and chat deltas."""

from __future__ import annotations

import itertools
import re
from dataclasses import dataclass
from typing import Any

from ..schemas import AgentEvent, ChatDelta, ToolCall

WRITE_TOOLS = {"write_file", "patch", "edit_file", "apply_patch", "str_replace", "create_file"}
_COMMIT = re.compile(r"\bgit\b[^|;&]*\bcommit\b")
_ids = itertools.count(1)


@dataclass
class SessionMeta:
    live_id: str
    stored_id: str
    profile: str = "default"
    title: str = ""
    project_id: str | None = None
    project: str | None = None
    status: str = "idle"
    tool: str | None = None
    tool_started_at: str | None = None

    @property
    def node(self) -> str:
        return self.project_id or f"profile:{self.profile}"


def clip(text: str, limit: int = 80) -> str:
    text = " ".join(text.split())
    return text if len(text) <= limit else text[: limit - 1] + "…"


def agent_event(
    meta: SessionMeta, ts: str, kind: str, action: str = "", **extra: Any
) -> AgentEvent:
    return AgentEvent(
        id=f"h{next(_ids)}",
        ts=ts,
        type=kind,  # type: ignore[arg-type]
        node=meta.node,
        project=meta.project or meta.profile,
        profile=meta.profile,
        session_id=meta.stored_id,
        action=clip(action),
        **extra,
    )


def normalize(
    meta: SessionMeta, event: str, payload: dict[str, Any], ts: str
) -> tuple[list[AgentEvent], ChatDelta | None]:
    """Translate one gateway event; updates ``meta`` with the live status."""

    def chat(kind: str, text: str = "", tool: ToolCall | None = None) -> ChatDelta:
        return ChatDelta(
            session_id=meta.stored_id,
            live_id=meta.live_id,
            kind=kind,  # type: ignore[arg-type]
            text=text,
            tool=tool,
        )

    if event == "message.start":
        meta.status = "working"
        return [agent_event(meta, ts, "session_start", meta.title or "turn started")], chat("start")
    if event == "message.delta":
        text = payload.get("text")
        meta.status = "streaming"
        return [], chat("delta", text) if text else None
    if event == "message.complete":
        meta.status, meta.tool, meta.tool_started_at = "idle", None, None
        failed = payload.get("status") == "error" or bool(payload.get("error"))
        final = payload.get("text") if isinstance(payload.get("text"), str) else ""
        if failed:
            reason = str(payload.get("error") or "turn failed")
            return [agent_event(meta, ts, "error", reason)], chat("error", reason)
        return [agent_event(meta, ts, "session_end", "turn complete")], chat(
            "complete", final or ""
        )
    if event == "error":
        message = str(payload.get("message") or "session error")
        return [agent_event(meta, ts, "error", message)], chat("error", message)
    if event == "session.title":
        meta.title = str(payload.get("title") or meta.title)
        return [], None
    if event == "tool.start":
        name = str(payload.get("name") or "tool")
        context = str(payload.get("context") or "")
        tool_id = str(payload.get("tool_id") or "")
        meta.status, meta.tool, meta.tool_started_at = "working", name, ts
        call = ToolCall(id=tool_id, name=name, context=clip(context, 200), status="running")
        return (
            [agent_event(meta, ts, "tool_start", f"{name} {context}", tool=name, ref=tool_id)],
            chat("tool", tool=call),
        )
    if event == "tool.complete":
        name = str(payload.get("name") or "tool")
        tool_id = str(payload.get("tool_id") or "")
        duration = payload.get("duration_s")
        duration_ms = int(float(duration) * 1000) if duration is not None else None
        summary = str(payload.get("summary") or "")
        args = payload.get("args") or {}
        meta.tool, meta.tool_started_at = None, None
        events = [
            agent_event(
                meta,
                ts,
                "tool_end",
                f"{name} {summary}",
                tool=name,
                ref=tool_id,
                duration_ms=duration_ms,
            )
        ]
        command = str(args.get("command") or "")
        if name in WRITE_TOOLS:
            target = str(args.get("path") or args.get("file_path") or "file")
            events.append(agent_event(meta, ts, "file_write", f"wrote {target}", tool=name))
        elif _COMMIT.search(command):
            events.append(agent_event(meta, ts, "commit", command, tool=name))
        call = ToolCall(
            id=tool_id,
            name=name,
            summary=clip(summary, 400),
            status="done",
            duration_ms=duration_ms,
        )
        return events, chat("tool", tool=call)
    return [], None
