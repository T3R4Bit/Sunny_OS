"""Speech to text, text to speech, and the (unbuilt) live voice pipeline.

Both speech services are separate local servers with OpenAI-style HTTP endpoints: Kokoro-FastAPI
for speech and a faster-whisper server for transcription. Audio only goes to an address on this
machine, the local network or the tailnet.

Clients record and play; core only passes audio on. A microphone that core itself listens to is not
built. When it is, that pipeline runs in an isolated child process under a supervisor (the Sunny V2
rule), and ``VoiceAdapter`` is the only thing the rest of core sees of it.
"""

from __future__ import annotations

import abc
import io
import json
import re
import wave
from collections.abc import AsyncIterator
from dataclasses import dataclass

import httpx

from ..network import address, host_scope
from . import SourceError, Unconfigured

#: The largest recording accepted and the largest speech returned.
AUDIO_LIMIT = 10 * 1024 * 1024
TEXT_LIMIT = 1000
#: Audio types accepted for transcription, with the file ending each is sent under.
AUDIO_TYPES = {
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/ogg": "ogg",
    "audio/webm": "webm",
    "audio/flac": "flac",
}


class VoiceAdapter(abc.ABC):
    """The live pipeline: listening and speaking. Nothing implements it yet."""

    @abc.abstractmethod
    async def start(self) -> None: ...

    @abc.abstractmethod
    async def stop(self) -> None: ...

    @abc.abstractmethod
    def transcripts(self) -> AsyncIterator[str]:
        """Final utterances. They feed the same phrase handling as typed text."""

    @abc.abstractmethod
    async def speak(self, text: str) -> None: ...


@dataclass(frozen=True)
class Speech:
    audio: bytes
    content_type: str


class SpeechToText(abc.ABC):
    mode = "real"
    #: Shown while it is not configured.
    missing = "Set SUNNY_OS_STT_URL"

    @abc.abstractmethod
    async def check(self) -> None:
        """Reads only."""

    @abc.abstractmethod
    async def transcribe(self, audio: bytes, content_type: str) -> str: ...


class TextToSpeech(abc.ABC):
    mode = "real"
    missing = "Set SUNNY_OS_TTS_URL"

    @abc.abstractmethod
    async def check(self) -> None:
        """Reads only."""

    @abc.abstractmethod
    async def voices(self) -> list[str]:
        """The names of the voices it has."""

    @abc.abstractmethod
    async def synthesize(self, text: str, voice: str, speed: float) -> Speech: ...


class UnconfiguredStt(SpeechToText):
    mode = "unconfigured"

    def __init__(self, missing: str = SpeechToText.missing) -> None:
        self.missing = missing

    async def check(self) -> None:
        raise Unconfigured(self.missing)

    async def transcribe(self, audio: bytes, content_type: str) -> str:
        raise Unconfigured(self.missing)


class UnconfiguredTts(TextToSpeech):
    mode = "unconfigured"

    def __init__(self, missing: str = TextToSpeech.missing) -> None:
        self.missing = missing

    async def check(self) -> None:
        raise Unconfigured(self.missing)

    async def voices(self) -> list[str]:
        raise Unconfigured(self.missing)

    async def synthesize(self, text: str, voice: str, speed: float) -> Speech:
        raise Unconfigured(self.missing)


class FixtureStt(SpeechToText):
    mode = "fixture"

    async def check(self) -> None:
        return None

    async def transcribe(self, audio: bytes, content_type: str) -> str:
        return "Fixture transcript."


def silence(seconds: float = 0.2, rate: int = 16_000) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(rate)
        file.writeframes(bytes(2 * int(seconds * rate)))
    return out.getvalue()


class FixtureTts(TextToSpeech):
    """Silence, about as long as the text would take to say: nothing is synthesised."""

    mode = "fixture"

    async def check(self) -> None:
        return None

    async def voices(self) -> list[str]:
        return ["af_bella", "af_heart", "af_nicole", "am_michael", "bf_emma", "bm_george"]

    async def synthesize(self, text: str, voice: str, speed: float) -> Speech:
        return Speech(silence(min(8.0, 0.2 + len(text) / 15 / speed), 8000), "audio/wav")


class _Server:
    """Requests to one speech server. Messages never quote its address."""

    def __init__(
        self, url: str, name: str, key: str = "", transport: httpx.AsyncBaseTransport | None = None
    ) -> None:
        self.url = url.rstrip("/").removesuffix("/v1")
        self.name = name
        self.headers = {"Authorization": f"Bearer {key}"} if key else {}
        self.transport = transport

    async def request(self, method: str, path: str, wait: float, **kwargs) -> tuple[bytes, str]:
        try:
            # No proxy from the environment and no redirects: audio stays on its way home.
            async with (
                httpx.AsyncClient(timeout=wait, trust_env=False, transport=self.transport) as http,
                http.stream(
                    method, f"{self.url}{path}", headers=self.headers, **kwargs
                ) as response,
            ):
                if response.status_code in (401, 403):
                    raise SourceError(f"{self.name} refused the key (SUNNY_OS_SPEECH_KEY)")
                if response.status_code != 200:
                    raise SourceError(f"{self.name} answered {response.status_code}")
                body = bytearray()
                async for chunk in response.aiter_bytes():
                    body += chunk
                    if len(body) > AUDIO_LIMIT:
                        raise SourceError(f"{self.name} sent too much")
                kind = response.headers.get("content-type", "")
                return bytes(body), kind.split(";")[0].strip().lower()
        except httpx.HTTPError as error:
            raise SourceError(f"{self.name} did not answer ({type(error).__name__})") from error

    async def check(self) -> None:
        body, _ = await self.request("GET", "/v1/models", 10)
        try:
            listed = json.loads(body)
        except ValueError:
            listed = None
        if not isinstance(listed, dict) or "data" not in listed:
            raise SourceError(f"{self.name} did not list its models")


class HttpStt(SpeechToText):
    def __init__(
        self,
        url: str,
        model: str,
        key: str = "",
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.server = _Server(url, "Speech to text", key, transport)
        self.model = model

    async def check(self) -> None:
        await self.server.check()

    async def transcribe(self, audio: bytes, content_type: str) -> str:
        name = f"speech.{AUDIO_TYPES[content_type]}"
        body, _ = await self.server.request(
            "POST",
            "/v1/audio/transcriptions",
            120,
            data={"model": self.model, "response_format": "json"},
            files={"file": (name, audio, content_type)},
        )
        try:
            text = json.loads(body)["text"]
        except (ValueError, KeyError, TypeError) as error:
            raise SourceError("Speech to text sent no text") from error
        return str(text).strip()


def _sound(audio: bytes, kind: str) -> str:
    """The type of what came back. Some servers do not name it, so the first bytes are read too."""
    if audio.startswith(b"RIFF"):
        return "audio/wav"
    if audio.startswith(b"ID3") or audio[:2] in (b"\xff\xfb", b"\xff\xf3", b"\xff\xf2"):
        return "audio/mpeg"
    return kind if audio and kind.startswith("audio/") else ""


class HttpTts(TextToSpeech):
    """Kokoro-FastAPI, or Speaches, which differ in their voices but not in these requests."""

    def __init__(
        self,
        url: str,
        model: str,
        key: str = "",
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.server = _Server(url, "Text to speech", key, transport)
        self.model = model

    async def check(self) -> None:
        await self.server.check()

    async def voices(self) -> list[str]:
        body, _ = await self.server.request("GET", "/v1/audio/voices", 10)
        try:
            listed = json.loads(body)["voices"]
            names = {
                str(one.get("id") or one["name"]) if isinstance(one, dict) else str(one)
                for one in listed
            }
        except (ValueError, KeyError, TypeError) as error:
            raise SourceError("Text to speech did not list its voices") from error
        return sorted(name for name in names if re.fullmatch(r"[A-Za-z0-9][\w.\-]{0,63}", name))

    async def synthesize(self, text: str, voice: str, speed: float) -> Speech:
        audio, kind = await self.server.request(
            "POST",
            "/v1/audio/speech",
            60,
            json={
                "model": self.model,
                "input": text,
                "voice": voice,
                "speed": speed,
                # A tenth of the size of wav, which matters on a phone away from home.
                "response_format": "mp3",
                # The whole sentence at once. Streamed audio comes without its length.
                "stream": False,
            },
        )
        sound = _sound(audio, kind)
        if not sound:
            raise SourceError("Text to speech sent no audio")
        return Speech(audio, sound)


def _refusal(url: str, setting: str) -> str:
    """Why an address cannot be used, or nothing."""
    if not url:
        return f"Set {setting}"
    found = address(url)
    if not found:
        return f"{setting} must be an http or https address"
    if host_scope(found[0]) == "internet":
        return f"{setting} must be on this machine, the local network or the tailnet"
    return ""


def build_stt(url: str, model: str, key: str = "") -> SpeechToText:
    why = _refusal(url, "SUNNY_OS_STT_URL")
    return UnconfiguredStt(why) if why else HttpStt(url, model, key)


def build_tts(url: str, model: str, key: str = "") -> TextToSpeech:
    why = _refusal(url, "SUNNY_OS_TTS_URL")
    return UnconfiguredTts(why) if why else HttpTts(url, model, key)
