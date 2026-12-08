"""The open-ended question fallback: say what is not connected, and answer only from the docs.

Which things are connected is stated by core from the capability registry, never by the model.
The model sees the question, matching passages from Sunny OS's own docs and those states. Without
a passage it is not called at all.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable

from ..capabilities import CapabilityRegistry
from ..compute import QueueFull
from ..hermes.base import HermesAdapter, HermesUnavailable
from ..schemas import AnswerSource, AskAnswer, Connection
from ..spend import BudgetExceeded, Llm
from .docs import DocSearch, Passage

log = logging.getLogger(__name__)

MAX_TOKENS = 500
NOT_COVERED = "NOT COVERED"

INSTRUCTIONS = f"""TASK: answer-from-docs
You are Sunny, answering the owner's question about Sunny OS.
Use only the PASSAGES and CONNECTIONS given. Do not use other knowledge and do not guess.
Never say something is connected, working or built unless the input says so. Passages from the
plan describe work that is not built unless they say it is.
You have no access to the owner's data, mail, calendar or devices here.
If the input does not answer the question, reply with exactly: {NOT_COVERED}
Otherwise answer in at most five plain sentences. No greeting, no emoji."""

#: Words in a question that point at an integration in the registry.
MENTIONS: dict[str, tuple[str, ...]] = {
    "hermes": ("hermes",),
    "calendar": ("calendar", "ics", "ical"),
    "weather": ("weather", "forecast", "barometric", "air pressure"),
    "garmin": ("garmin", "watch", "readiness"),
    "money": ("money", "bank", "spending", "budget app", "net worth"),
    "metrics": ("metrics", "gpu", "node exporter", "cpu usage"),
    "vault": ("vault", "obsidian"),
    "homeassistant": ("home assistant", "homeassistant"),
    "stt": ("speech to text", "transcription", "transcribe", "dictation", "whisper"),
    "tts": ("text to speech", "kokoro", "speak aloud", "voice"),
    "projects": ("projects folder", "project wizard"),
    "mail": ("mail", "email", "e-mail", "inbox", "gmail"),
    "search": ("web search", "searxng"),
}
#: Things people may ask for that Sunny OS has no integration for.
UNBUILT: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    ("spotify", "Spotify", ("spotify", "play music")),
    ("calories", "Photo calorie tracking", ("calorie", "calories", "food photo")),
)


def _mentions(question: str, words: tuple[str, ...]) -> bool:
    return any(re.search(rf"(?<![a-z]){re.escape(w)}s?(?![a-z])", question) for w in words)


class Asker:
    def __init__(
        self,
        llm: Llm,
        hermes: HermesAdapter,
        capabilities: CapabilityRegistry,
        docs: DocSearch,
        on_unanswered: Callable[[str], None] = lambda question: None,
    ) -> None:
        self.llm = llm
        self.hermes = hermes
        self.capabilities = capabilities
        self.docs = docs
        self.on_unanswered = on_unanswered

    def connections(self, question: str) -> list[Connection]:
        """The state of everything the question names."""
        lowered = question.lower()
        known = {c.id: c for c in self.capabilities.list()}
        out = []
        for key, found in known.items():
            if _mentions(lowered, MENTIONS.get(key, (key,))):
                out.append(
                    Connection(
                        id=key,
                        name=found.name,
                        state=found.status,
                        fixture=found.fixture,
                        detail=found.detail,
                        settings=found.settings,
                    )
                )
        for key, name, words in UNBUILT:
            if key not in known and _mentions(lowered, words):
                out.append(Connection(id=key, name=name, state="not_built"))
        return out

    @staticmethod
    def describe(item: Connection) -> str:
        if item.state == "not_built":
            return f"{item.name} is not connected: Sunny OS has no integration for it."
        if item.state == "not_configured":
            needs = f" It needs {', '.join(item.settings)}." if item.settings else ""
            return f"{item.name} is not connected: it is not configured.{needs}"
        if item.state == "failing":
            why = f" ({item.detail})" if item.detail else ""
            return f"{item.name} is not connected: the last check failed{why}."
        if item.state == "unchecked":
            return f"{item.name} is set up but has not been checked yet."
        sample = " with sample data" if item.fixture else ""
        return f"{item.name} is connected{sample}."

    def _input(self, question: str, passages: list[Passage], found: list[Connection]) -> str:
        quoted = "\n\n".join(f"[{p.title}]\n{p.text}" for p in passages)
        states = "\n".join(self.describe(c) for c in found) or "None named in the question."
        return f"CONNECTIONS:\n{states}\n\nPASSAGES:\n{quoted}\n\nQUESTION:\n{question}"

    async def ask(self, question: str) -> AskAnswer:
        question = " ".join(question.split())
        found = self.connections(question)
        # A question that names an integration is also answered from what the docs say about it.
        passages = self.docs.search(question) or self.docs.search(" ".join(c.name for c in found))
        missing = [c for c in found if c.state in ("not_built", "not_configured", "failing")]
        facts = "\n\n".join(self.describe(c) for c in missing)
        sources = [AnswerSource(title=p.title, excerpt=p.text) for p in passages]

        def reply(text: str, *, covered: bool, by: str = "docs", note: str = "") -> AskAnswer:
            return AskAnswer.model_validate(
                {
                    "covered": covered,
                    "by": by,
                    "answer": "\n\n".join(part for part in (facts, text) if part),
                    "note": note,
                    "connections": found,
                    "sources": sources if covered else [],
                    "fixture": self.hermes.mode == "fixture",
                }
            )

        nothing = (
            "Not connected: Sunny OS's docs do not cover that, and nothing here can look it up."
        )

        def unanswered() -> AskAnswer:
            # A named integration is itself an answer; anything else is not known here.
            if not facts:
                self.on_unanswered(question)
            return reply("" if facts else nothing, covered=False)

        if not passages:
            return unanswered()
        quoted = "The closest passages in Sunny OS's docs are below."
        if self.hermes.mode == "unconfigured":
            return reply(
                quoted, covered=True, note="Hermes is not connected, so no model read them."
            )
        try:
            said = (
                await self.llm.ask(
                    INSTRUCTIONS,
                    self._input(question, passages, found),
                    max_tokens=MAX_TOKENS,
                    priority="now",
                    kind="ask",
                )
            ).strip()
        except (BudgetExceeded, QueueFull) as error:
            return reply(quoted, covered=True, note=f"No model was asked: {error}.")
        except (HermesUnavailable, TimeoutError) as error:
            log.warning("ask: %s", type(error).__name__)
            return reply(quoted, covered=True, note="Hermes did not answer, so no model read them.")
        if not said or said.upper().strip(" .\"'*") == NOT_COVERED:
            return unanswered()
        return reply(said, covered=True, by="model")
