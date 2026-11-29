"""Voice is not part of v0.

When it is built, the audio pipeline runs in an isolated child process under a supervisor (the
Sunny V2 rule), and this interface is the only thing the rest of core sees.
"""

from __future__ import annotations

import abc
from collections.abc import AsyncIterator


class VoiceAdapter(abc.ABC):
    @abc.abstractmethod
    async def start(self) -> None: ...

    @abc.abstractmethod
    async def stop(self) -> None: ...

    @abc.abstractmethod
    def transcripts(self) -> AsyncIterator[str]:
        """Final utterances. They feed the same phrase handling as typed text."""

    @abc.abstractmethod
    async def speak(self, text: str) -> None: ...
