"""The network map, the compute queue and the local speech services.

None of these routes opts in to the kiosk.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ..adapters import SourceError, Unconfigured
from ..adapters.voice import AUDIO_LIMIT, AUDIO_TYPES
from ..auth import Device
from ..compute import QueueFull
from ..schemas import ComputeQueueData, NetworkMap, SpeakIn, Transcript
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


def _speaker(device: Device = Depends(write), core: Core = Depends(get_core)) -> Device:
    if not core.voice_limit.allow(device.id):
        raise HTTPException(429, "too many voice requests; wait a minute")
    return device


async def _recording(request: Request) -> bytes:
    """The body, refused as soon as it is too large."""
    too_large = HTTPException(413, "the recording is larger than 10 MB")
    declared = request.headers.get("content-length", "")
    if declared.isdigit() and int(declared) > AUDIO_LIMIT:
        raise too_large
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > AUDIO_LIMIT:
            raise too_large
    if not body:
        raise HTTPException(422, "no audio was sent")
    return bytes(body)


@router.post(
    "/voice/transcribe",
    response_model=Transcript,
    dependencies=[Depends(_speaker)],
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {"audio/*": {"schema": {"type": "string", "format": "binary"}}},
        }
    },
)
async def transcribe(request: Request, core: Core = Depends(get_core)) -> Transcript:
    """The recording is passed on and not kept."""
    kind = request.headers.get("content-type", "").split(";")[0].strip().lower()
    if kind not in AUDIO_TYPES:
        raise HTTPException(415, f"send one of: {', '.join(AUDIO_TYPES)}")
    audio = await _recording(request)
    try:
        return Transcript(text=await core.transcribe(audio, kind, "now"))
    except QueueFull as error:
        raise HTTPException(429, str(error)) from error
    except Unconfigured as error:
        raise HTTPException(503, f"Speech to text is not configured. {error}") from error
    except SourceError as error:
        raise HTTPException(502, str(error)) from error


@router.post(
    "/voice/speak",
    dependencies=[Depends(_speaker)],
    response_class=Response,
    responses={200: {"content": {"audio/wav": {}}}},
)
async def speak(body: SpeakIn, core: Core = Depends(get_core)) -> Response:
    try:
        speech = await core.speak(body.text, "now")
    except QueueFull as error:
        raise HTTPException(429, str(error)) from error
    except Unconfigured as error:
        raise HTTPException(503, f"Text to speech is not configured. {error}") from error
    except SourceError as error:
        raise HTTPException(502, str(error)) from error
    return Response(speech.audio, media_type=speech.content_type)
