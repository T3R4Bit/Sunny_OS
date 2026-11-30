"""Splitting a chat into linked chats, one for each task the owner writes."""

from __future__ import annotations

import asyncio

from .clock import Clock, iso
from .db import Database
from .hermes.base import HermesAdapter
from .schemas import ChatLink, ChatThread

#: How many split chats may be working at once, across every parent.
MAX_RUNNING = 4
TITLE_LIMIT = 60


class SplitRefused(Exception):
    pass


def _title(task: str) -> str:
    line = task.splitlines()[0]
    return line if len(line) <= TITLE_LIMIT else line[: TITLE_LIMIT - 1] + "…"


class ChatSplits:
    def __init__(self, db: Database, clock: Clock, hermes: HermesAdapter) -> None:
        self.db = db
        self.clock = clock
        self.hermes = hermes
        # One split at a time, so two requests cannot both fit under the limit.
        self._lock = asyncio.Lock()

    def _parent_row(self, chat_id: str) -> dict | None:
        return self.db.one("SELECT * FROM chat_splits WHERE child_id = ?", (chat_id,))

    def link(self, thread: ChatThread) -> ChatThread:
        """Adds the chat this one was split from, and the chats split from it."""
        if row := self._parent_row(thread.chat.id):
            thread.parent = ChatLink(
                id=row["parent_id"], profile=row["profile"], title=row["parent_title"]
            )
        thread.children = [
            ChatLink(id=r["child_id"], profile=r["profile"], title=r["title"])
            for r in self.db.all(
                "SELECT * FROM chat_splits WHERE parent_id = ? AND profile = ? "
                "ORDER BY created_at, position",
                (thread.chat.id, thread.chat.profile),
            )
        ]
        return thread

    async def split(
        self, profile: str, chat_id: str, tasks: list[str], request_id: str
    ) -> list[ChatLink]:
        async with self._lock:
            if self._parent_row(chat_id):
                raise SplitRefused("A split chat cannot be split again")
            parent = await self.hermes.thread(profile, chat_id)
            # Hermes stores a chat only once it has a message, and a link needs a stored parent.
            if not parent.messages:
                raise SplitRefused("Send a message in this chat first")
            # A repeat of the same request starts only what the first one did not.
            done = {
                r["position"]: r
                for r in self.db.all(
                    "SELECT * FROM chat_splits WHERE parent_id = ? AND request_id = ?",
                    (chat_id, request_id),
                )
            }
            known = {r["child_id"] for r in self.db.all("SELECT child_id FROM chat_splits")}
            running = len(await self.hermes.running_chats(known))
            starting = len(tasks) - len(done)
            if starting > 0 and running + starting > MAX_RUNNING:
                raise SplitRefused(
                    f"At most {MAX_RUNNING} split chats can run at once; {running} running now"
                )
            made = []
            for position, task in enumerate(tasks):
                if row := done.get(position):
                    made.append(ChatLink(id=row["child_id"], profile=profile, title=row["title"]))
                    continue
                title = _title(task)
                child = await self.hermes.create_session(
                    profile, parent.chat.cwd, title, f"{request_id}-{position}", chat_id
                )
                await self.hermes.submit(profile, child.id, task)
                self.db.run(
                    "INSERT INTO chat_splits (child_id, parent_id, profile, title, parent_title, "
                    "request_id, position, created_at) VALUES (?,?,?,?,?,?,?,?)",
                    (
                        child.id,
                        chat_id,
                        profile,
                        title,
                        parent.chat.title,
                        request_id,
                        position,
                        iso(self.clock.now()),
                    ),
                )
                made.append(ChatLink(id=child.id, profile=profile, title=title))
            return made
