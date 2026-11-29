"""Local speech services: fixture, unconfigured and HTTP behaviour. No real server is called."""

import io
import json
import wave

import httpx
import pytest
from sunny_os_core.adapters import SourceError, Unconfigured
from sunny_os_core.adapters.voice import (
    AUDIO_LIMIT,
    HttpStt,
    HttpTts,
    build_stt,
    build_tts,
    silence,
)
from sunny_os_core.config import Settings
from sunny_os_core.container import Core
from sunny_os_core.db import Database
from sunny_os_core.hermes.unconfigured import UnconfiguredHermes

BASE = "http://speech.home.arpa:8000"


def served(handler):
    seen: list[httpx.Request] = []

    def answer(request: httpx.Request) -> httpx.Response:
        request.read()
        seen.append(request)
        return handler(request)

    return httpx.MockTransport(answer), seen


async def test_transcription_posts_the_file_and_reads_the_text():
    transport, seen = served(lambda r: httpx.Response(200, json={"text": " good night "}))
    stt = HttpStt(f"{BASE}/v1/", "small", transport)
    assert await stt.transcribe(b"RIFFxxxx", "audio/wav") == "good night"
    [request] = seen
    assert str(request.url) == f"{BASE}/v1/audio/transcriptions"
    assert b'filename="speech.wav"' in request.content and b"small" in request.content


async def test_speech_asks_for_wav():
    transport, seen = served(
        lambda r: httpx.Response(200, content=silence(), headers={"content-type": "audio/wav"})
    )
    speech = await HttpTts(BASE, "kokoro", "af_heart", transport).synthesize("hello")
    assert speech.content_type == "audio/wav" and speech.audio.startswith(b"RIFF")
    assert json.loads(seen[0].content) == {
        "model": "kokoro",
        "input": "hello",
        "voice": "af_heart",
        "response_format": "wav",
    }


async def test_checks_only_read():
    transport, seen = served(lambda r: httpx.Response(200, json={"data": []}))
    await HttpStt(BASE, "m", transport).check()
    await HttpTts(BASE, "m", "v", transport).check()
    assert [(r.method, r.url.path) for r in seen] == [("GET", "/v1/models")] * 2


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(500, text="secret detail"),
        httpx.Response(302, headers={"location": "https://elsewhere.example"}),
        httpx.Response(200, text="<html>"),
        httpx.Response(200, content=b"x" * (AUDIO_LIMIT + 1)),
    ],
)
async def test_bad_answers_are_source_errors_without_the_address(response):
    transport, seen = served(lambda r: response)
    for work in (
        HttpStt(BASE, "m", transport).check(),
        HttpStt(BASE, "m", transport).transcribe(b"x", "audio/ogg"),
        HttpTts(BASE, "m", "v", transport).synthesize("hi"),
    ):
        with pytest.raises(SourceError) as caught:
            await work
        assert "home.arpa" not in str(caught.value)
        assert "secret detail" not in str(caught.value)
    assert len(seen) == 3  # a redirect is not followed


async def test_a_refused_connection_is_a_source_error():
    def refuse(request):
        raise httpx.ConnectError(f"cannot reach {request.url}")

    with pytest.raises(SourceError) as caught:
        await HttpStt(BASE, "m", httpx.MockTransport(refuse)).check()
    assert "home.arpa" not in str(caught.value)


@pytest.mark.parametrize(
    "url", ["", "ftp://nas", "https://api.openai.com", "http://8.8.8.8:8000", "nas:8000"]
)
async def test_unusable_addresses_stay_off(url):
    for adapter in (build_stt(url, "m"), build_tts(url, "m", "v")):
        assert adapter.mode == "unconfigured" and "SUNNY_OS_" in adapter.missing
        with pytest.raises(Unconfigured):
            await adapter.check()


@pytest.mark.parametrize(
    "url", ["http://localhost:8880", "http://nas:8880", "http://100.64.1.2:8880", BASE]
)
def test_local_addresses_are_used(url):
    assert build_stt(url, "m").mode == build_tts(url, "m", "v").mode == "real"


def test_fixture_routes(client, tokens):
    web = tokens("web")
    heard = client.post(
        "/api/voice/transcribe",
        content=silence(),
        headers={**web, "content-type": "audio/wav"},
    )
    assert heard.json() == {"text": "Fixture transcript."}
    said = client.post("/api/voice/speak", json={"text": "hello"}, headers=web)
    assert said.headers["content-type"] == "audio/wav"
    with wave.open(io.BytesIO(said.content)) as file:
        assert file.getnframes() > 0


def test_route_limits_on_input(client, tokens):
    web = {**tokens("web"), "content-type": "audio/wav"}
    post = lambda **kw: client.post("/api/voice/transcribe", **kw).status_code  # noqa: E731
    assert post(content=b"", headers=web) == 422
    assert post(content=b"x", headers={**web, "content-type": "text/plain"}) == 415
    assert post(content=b"x" * (AUDIO_LIMIT + 1), headers=web) == 413
    # Sent in pieces, with no length declared.
    pieces = iter([b"x" * AUDIO_LIMIT, b"x"])
    assert post(content=pieces, headers=web) == 413
    speak = client.post("/api/voice/speak", json={"text": "x" * 1001}, headers=web)
    assert speak.status_code == 422


def test_routes_are_closed_to_kiosk_phone_and_readers(client, tokens, core):
    _, token = core.auth.create("reader", ["read"])
    for headers, code in (
        ({}, 401),
        (tokens("kiosk"), 403),
        (tokens("phone"), 403),
        ({"Authorization": f"Bearer {token}"}, 403),
    ):
        audio = {**headers, "content-type": "audio/wav"}
        assert client.post("/api/voice/transcribe", content=b"x", headers=audio).status_code == code
        speak = client.post("/api/voice/speak", json={"text": "x"}, headers=headers)
        assert speak.status_code == code


def test_unconfigured_core_says_what_to_set(tmp_path, clock):
    from fastapi.testclient import TestClient
    from sunny_os_core.app import create_app
    from sunny_os_core.auth import PRESETS

    settings = Settings(
        _env_file=None,
        SUNNY_OS_FIXTURES=False,
        SUNNY_OS_DATA_DIR=tmp_path,
        SUNNY_OS_VAULT_DIR=tmp_path / "vault",
    )
    real = Core(settings, clock=clock, db=Database(":memory:"), hermes=UnconfiguredHermes())
    assert real.stt.mode == real.tts.mode == "unconfigured"
    with TestClient(
        create_app(core=real), base_url="https://testserver", client=("100.64.0.5", 50000)
    ) as client:
        _, token = real.auth.create("web", PRESETS["web"])
        headers = {"Authorization": f"Bearer {token}"}
        said = client.post("/api/voice/speak", json={"text": "x"}, headers=headers)
        assert said.status_code == 503 and "SUNNY_OS_TTS_URL" in said.json()["detail"]
