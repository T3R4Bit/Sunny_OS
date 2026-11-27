"""The agent event log, the Observer snapshot and per-project counts."""

from __future__ import annotations

import json
import logging
from collections import defaultdict
from datetime import date, timedelta

from .clock import Clock, iso, parse_iso
from .db import Database
from .hermes import HermesAdapter, HermesUnavailable
from .schemas import (
    ActivityData,
    AgentEvent,
    ObserverNode,
    ObserverSnapshot,
    ProjectActivity,
    ProjectSummary,
)

log = logging.getLogger(__name__)
RETENTION = timedelta(days=60)


class ActivityLog:
    def __init__(
        self, db: Database, clock: Clock, hermes: HermesAdapter, profiles: list[str]
    ) -> None:
        self.db = db
        self.clock = clock
        self.hermes = hermes
        self.profiles = profiles

    def record(self, event: AgentEvent) -> None:
        self.db.run(
            "INSERT INTO events (ts, type, body) VALUES (?,?,?)",
            (event.ts, event.type, event.model_dump_json(exclude_none=True)),
        )

    def prune(self) -> None:
        self.db.run("DELETE FROM events WHERE ts < ?", (iso(self.clock.now() - RETENTION),))

    def recent(self, limit: int = 60) -> list[AgentEvent]:
        rows = self.db.all("SELECT body FROM events ORDER BY id DESC LIMIT ?", (limit,))
        return [AgentEvent(**json.loads(r["body"])) for r in reversed(rows)]

    def since(self, days: int) -> list[AgentEvent]:
        start = iso(self.clock.now() - timedelta(days=days))
        rows = self.db.all("SELECT body FROM events WHERE ts >= ? ORDER BY id", (start,))
        return [AgentEvent(**json.loads(r["body"])) for r in rows]

    async def projects(self) -> list[ProjectSummary]:
        out: list[ProjectSummary] = []
        for profile in self.profiles:
            out += await self.hermes.projects(profile)
        return out

    async def summary(self) -> ActivityData:
        sessions: dict[str, set] = defaultdict(set)
        commits: dict[str, int] = defaultdict(int)
        for event in self.since(7):
            if event.session_id:
                sessions[event.node].add(event.session_id)
            if event.type == "commit":
                commits[event.node] += 1
        rows = [
            ProjectActivity(
                id=p.id,
                name=p.name,
                profile=p.profile,
                sessions_7d=len(sessions[p.id]),
                commits_7d=commits[p.id],
                last_active=p.last_active,
            )
            for p in await self.projects()
        ]
        rows.sort(key=lambda r: (r.sessions_7d + r.commits_7d, r.last_active or ""), reverse=True)
        return ActivityData(projects=rows)

    def weekly(self, weeks: int = 6) -> dict[str, dict[date, tuple[int, int]]]:
        """project -> Monday -> (sessions, commits)."""
        sessions: dict[tuple[str, date], set] = defaultdict(set)
        commits: dict[tuple[str, date], int] = defaultdict(int)
        for event in self.since(weeks * 7):
            if not event.session_id:
                continue
            day = parse_iso(event.ts).date()
            key = (event.project, day - timedelta(days=day.weekday()))
            sessions[key].add(event.session_id)
            if event.type == "commit":
                commits[key] += 1
        out: dict[str, dict[date, tuple[int, int]]] = defaultdict(dict)
        for (project, week), ids in sessions.items():
            out[project][week] = (len(ids), commits[(project, week)])
        return out

    async def snapshot(self) -> ObserverSnapshot:
        nodes = [
            ObserverNode(id=f"profile:{p}", label=p, kind="profile", profile=p)
            for p in self.profiles
        ]
        latency = None
        extra: list[AgentEvent] = []
        try:
            projects = await self.projects()
            nodes += [
                ObserverNode(id=p.id, label=p.name, kind="project", profile=p.profile)
                for p in projects[:14]
            ]
            latency = (await self.hermes.status()).latency_ms
            for approval in await self.hermes.approvals():
                node = approval.project or f"profile:{self.profiles[0]}"
                extra.append(
                    AgentEvent(
                        id=f"open-{approval.id}",
                        ts=approval.created_at,
                        type="approval",
                        node=node,
                        project=approval.project or self.profiles[0],
                        session_id=approval.session_id,
                        ref=approval.id,
                        action=approval.command,
                    )
                )
            for job in await self.hermes.scheduled():
                node = job.project or f"profile:{self.profiles[0]}"
                extra.append(
                    AgentEvent(
                        id=f"job-{job.id}",
                        ts=iso(self.clock.now()),
                        type="job_scheduled",
                        node=node,
                        project=job.project or self.profiles[0],
                        ref=job.id,
                        action=job.name,
                        run_at=job.run_at,
                    )
                )
        except HermesUnavailable as error:
            log.info("observer snapshot without Hermes: %s", error)
        return ObserverSnapshot(nodes=nodes, events=[*self.recent(40), *extra], latency_ms=latency)
