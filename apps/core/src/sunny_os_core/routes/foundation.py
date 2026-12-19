"""The network map, the compute queue and the local speech services.

None of these routes opts in to the kiosk.
"""

from __future__ import annotations

import base64

from fastapi import APIRouter, Depends, HTTPException

from ..adapters import SourceError, Unconfigured
from ..adapters.voice import AUDIO_LIMIT, AUDIO_TYPES
from ..auth import Device
from ..compute import QueueFull
from ..schemas import (
    ComputeQueueData,
    NetworkMap,
    Recording,
    SpeakIn,
    SpeechClip,
    Transcript,
    VoiceIn,
    VoiceInfo,
    VoiceList,
)
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["foundation"])
read = require("read")
write = require("chat")


@router.get("/network", response_model=NetworkMap, dependencies=[Depends(read)])
async def network(core: Core = Depends(get_core)) -> NetworkMap:
    return core.network_map()


@router.get("/queue", response_model=ComputeQueueData, dependencies=[Depends(read)])
async def compute_queue(core: Core = Depends(get_core)) -> ComputeQueueData:
    """What is running and waiting, by class. Never any of its text."""
    return core.queue_data()


# ── voice ─────────────────────────────────────────────────────────────────────

# Audio travels as JSON, because the desktop app passes text between its window and core.


def _listener(device: Device = Depends(write), core: Core = Depends(get_core)) -> None:
    if not core.voice_limit.allow(device.id):
        raise HTTPException(429, "too many voice requests; wait a minute")


def _speaker(device: Device = Depends(write), core: Core = Depends(get_core)) -> None:
    if not core.speak_limit.allow(device.id):
        raise HTTPException(429, "too much to say at once; wait a minute")


def _info(core: Core) -> VoiceInfo:
    known = {item.id: item for item in core.capabilities.list() if item.id in ("stt", "tts")}
    return VoiceInfo(
        speaks=known["tts"].status == "connected",
        hears=known["stt"].status == "connected",
        detail=known["tts"].detail,
        voice=core.speaking.voice,
        speed=core.speaking.speed,
    )


@router.get("/voice", response_model=VoiceInfo, dependencies=[Depends(read)])
async def voice(core: Core = Depends(get_core)) -> VoiceInfo:
    return _info(core)


@router.get("/voice/voices", response_model=VoiceList, dependencies=[Depends(write)])
async def voices(core: Core = Depends(get_core)) -> VoiceList:
    try:
        return VoiceList(voices=await core.speaking.voices())
    except Unconfigured as error:
        raise HTTPException(503, f"Text to speech is not configured. {error}") from error
    except SourceError as error:
        raise HTTPException(502, str(error)) from error


@router.put("/voice", response_model=VoiceInfo, dependencies=[Depends(write)])
async def choose_voice(body: VoiceIn, core: Core = Depends(get_core)) -> VoiceInfo:
    """One voice for every device, since it is Sunny's."""
    try:
        await core.speaking.change(body.voice, body.speed)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except Unconfigured as error:
        raise HTTPException(503, f"Text to speech is not configured. {error}") from error
    return _info(core)


@router.post("/voice/transcribe", response_model=Transcript, dependencies=[Depends(_listener)])
async def transcribe(body: Recording, core: Core = Depends(get_core)) -> Transcript:
    """The recording is passed on and not kept."""
    kind = body.type.split(";")[0].strip().lower()
    if kind not in AUDIO_TYPES:
        raise HTTPException(415, f"send one of: {', '.join(AUDIO_TYPES)}")
    try:
        audio = base64.b64decode(body.data, validate=True)
    except ValueError as error:
        raise HTTPException(422, "the recording did not arrive whole") from error
    if len(audio) > AUDIO_LIMIT:
        raise HTTPException(413, "the recording is larger than 10 MB")
    try:
        return Transcript(text=await core.transcribe(audio, kind, "now"))
    except QueueFull as error:
        raise HTTPException(429, str(error)) from error
    except Unconfigured as error:
        raise HTTPException(503, f"Speech to text is not configured. {error}") from error
    except SourceError as error:
        raise HTTPException(502, str(error)) from error


@router.post("/voice/speak", response_model=SpeechClip, dependencies=[Depends(_speaker)])
async def speak(body: SpeakIn, core: Core = Depends(get_core)) -> SpeechClip:
    try:
        if body.voice is not None:
            await core.speaking.check(body.voice)
        speech = await core.speaking.say(body.text, "now", body.voice, body.speed)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    except QueueFull as error:
        raise HTTPException(429, str(error)) from error
    except Unconfigured as error:
        raise HTTPException(503, f"Text to speech is not configured. {error}") from error
    except SourceError as error:
        raise HTTPException(502, str(error)) from error
    if speech is None:
        return SpeechClip(type="audio/wav", data="")
    return SpeechClip(type=speech.content_type, data=base64.b64encode(speech.audio).decode())
