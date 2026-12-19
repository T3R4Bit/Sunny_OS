"""Local speech services and what is said of a reply. No real server is called."""

import base64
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
from sunny_os_core.compute import Priority
from sunny_os_core.config import Settings
from sunny_os_core.container import Core
from sunny_os_core.db import Database
from sunny_os_core.hermes.unconfigured import UnconfiguredHermes
from sunny_os_core.speaking import CODE, PICTURE, TABLE, spoken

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
    stt = HttpStt(f"{BASE}/v1/", "small", transport=transport)
    assert await stt.transcribe(b"RIFFxxxx", "audio/wav") == "good night"
    [request] = seen
    assert str(request.url) == f"{BASE}/v1/audio/transcriptions"
    assert b'filename="speech.wav"' in request.content and b"small" in request.content


async def test_speech_is_asked_for_whole_and_small():
    transport, seen = served(
        lambda r: httpx.Response(200, content=b"ID3mp3", headers={"content-type": "audio/mpeg"})
    )
    tts = HttpTts(BASE, "kokoro", transport=transport)
    speech = await tts.synthesize("hello", "af_bella(2)+af_heart(1)", 1.1)
    assert speech.content_type == "audio/mpeg" and speech.audio == b"ID3mp3"
    assert json.loads(seen[0].content) == {
        "model": "kokoro",
        "input": "hello",
        "voice": "af_bella(2)+af_heart(1)",
        "speed": 1.1,
        "response_format": "mp3",
        "stream": False,
    }


@pytest.mark.parametrize(
    ("audio", "kind", "found"),
    [
        (silence(), "application/octet-stream", "audio/wav"),
        (b"\xff\xfbmp3", "", "audio/mpeg"),
        (b"OggS", "audio/ogg; codecs=opus", "audio/ogg"),
    ],
)
async def test_the_type_of_speech_is_read_from_it_when_not_named(audio, kind, found):
    transport, _ = served(
        lambda r: httpx.Response(200, content=audio, headers={"content-type": kind})
    )
    speech = await HttpTts(BASE, "m", transport=transport).synthesize("hi", "v", 1)
    assert speech.content_type == found


@pytest.mark.parametrize(
    "listed",
    [
        # Kokoro-FastAPI 0.10, its older form, and Speaches 0.9.
        [{"id": "bf_emma", "name": "bf_emma"}, {"id": "af_heart", "name": "af_heart"}],
        ["bf_emma", "af_heart"],
        [{"name": "af_heart", "language": "en"}, {"name": "bf_emma"}, {"name": "<b>no</b>"}],
    ],
)
async def test_voices_are_listed_by_name(listed):
    transport, seen = served(lambda r: httpx.Response(200, json={"voices": listed}))
    tts = HttpTts(BASE, "m", transport=transport)
    assert await tts.voices() == ["af_heart", "bf_emma"]
    assert seen[0].url.path == "/v1/audio/voices"


async def test_the_key_goes_with_every_request_and_a_refusal_names_the_setting():
    transport, seen = served(lambda r: httpx.Response(401, text="no"))
    for work in (
        HttpStt(BASE, "m", "secret-key", transport).check(),
        HttpTts(BASE, "m", "secret-key", transport).synthesize("hi", "v", 1),
    ):
        with pytest.raises(SourceError, match="SUNNY_OS_SPEECH_KEY") as caught:
            await work
        assert "secret-key" not in str(caught.value)
    assert [r.headers["authorization"] for r in seen] == ["Bearer secret-key"] * 2


async def test_checks_only_read():
    transport, seen = served(lambda r: httpx.Response(200, json={"data": []}))
    await HttpStt(BASE, "m", transport=transport).check()
    await HttpTts(BASE, "m", transport=transport).check()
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
        HttpStt(BASE, "m", transport=transport).check(),
        HttpStt(BASE, "m", transport=transport).transcribe(b"x", "audio/ogg"),
        HttpTts(BASE, "m", transport=transport).synthesize("hi", "v", 1),
        HttpTts(BASE, "m", transport=transport).voices(),
    ):
        with pytest.raises(SourceError) as caught:
            await work
        assert "home.arpa" not in str(caught.value)
        assert "secret detail" not in str(caught.value)
    assert len(seen) == 4  # a redirect is not followed


async def test_a_refused_connection_is_a_source_error():
    def refuse(request):
        raise httpx.ConnectError(f"cannot reach {request.url}")

    with pytest.raises(SourceError) as caught:
        await HttpStt(BASE, "m", transport=httpx.MockTransport(refuse)).check()
    assert "home.arpa" not in str(caught.value)


@pytest.mark.parametrize(
    "url", ["", "ftp://nas", "https://api.openai.com", "http://8.8.8.8:8000", "nas:8000"]
)
async def test_unusable_addresses_stay_off(url):
    for adapter in (build_stt(url, "m"), build_tts(url, "m")):
        assert adapter.mode == "unconfigured" and "SUNNY_OS_" in adapter.missing
        with pytest.raises(Unconfigured):
            await adapter.check()


@pytest.mark.parametrize(
    "url", ["http://localhost:8880", "http://nas:8880", "http://100.64.1.2:8880", BASE]
)
def test_local_addresses_are_used(url):
    assert build_stt(url, "m").mode == build_tts(url, "m").mode == "real"


def recording(audio=b"x", kind="audio/wav"):
    return {"type": kind, "data": base64.b64encode(audio).decode()}


def test_fixture_routes(client, tokens):
    web = tokens("web")
    heard = client.post("/api/voice/transcribe", json=recording(silence()), headers=web)
    assert heard.json() == {"text": "Fixture transcript."}
    said = client.post("/api/voice/speak", json={"text": "hello"}, headers=web).json()
    assert said["type"] == "audio/wav"
    with wave.open(io.BytesIO(base64.b64decode(said["data"]))) as file:
        assert file.getnframes() > 0
    # Nothing to say is not an error: a reply can end in a rule or an empty line.
    quiet = client.post("/api/voice/speak", json={"text": "---"}, headers=web)
    assert quiet.status_code == 200 and quiet.json()["data"] == ""


def test_route_limits_on_input(client, tokens):
    web = tokens("web")

    def post(body):
        return client.post("/api/voice/transcribe", json=body, headers=web).status_code

    assert post({"type": "audio/wav", "data": ""}) == 422
    assert post({"type": "audio/wav", "data": "not base64!"}) == 422
    assert post(recording(kind="text/plain")) == 415
    assert post(recording(kind="audio/webm;codecs=opus")) == 200
    assert post(recording(b"x" * (AUDIO_LIMIT + 1))) == 413

    def speak(**body):
        return client.post("/api/voice/speak", json=body, headers=web).status_code

    assert speak(text="word " * 250) == 422
    assert speak(text="x" * 4001) == 422
    # Long code is never said, so it is not too long.
    assert speak(text="```\n" + "x = 1\n" * 600 + "```") == 200
    assert speak(text="hi", voice="nobody") == 422
    assert speak(text="hi", speed=9) == 422


def test_routes_are_closed_to_kiosk_phone_and_readers(client, tokens, core):
    _, token = core.auth.create("reader", ["read"])
    for headers, code in (
        ({}, 401),
        (tokens("kiosk"), 403),
        (tokens("phone"), 403),
        ({"Authorization": f"Bearer {token}"}, 403),
    ):
        for call in (
            client.post("/api/voice/transcribe", json=recording(), headers=headers),
            client.post("/api/voice/speak", json={"text": "x"}, headers=headers),
            client.put("/api/voice", json={"voice": "af_bella", "speed": 1}, headers=headers),
        ):
            assert call.status_code == code


async def test_one_voice_is_kept_for_every_device(client, tokens, core):
    await core.capabilities.check()
    web = tokens("web")
    info = client.get("/api/voice", headers=web).json()
    assert info == {
        "speaks": True,
        "hears": True,
        "detail": "",
        "voice": "af_heart",
        "speed": 1.0,
    }
    listed = client.get("/api/voice/voices", headers=web).json()["voices"]
    assert "af_bella" in listed
    mix = {"voice": "af_bella(70)+af_heart(30)", "speed": 1.1}
    assert client.put("/api/voice", json=mix, headers=web).json()["voice"] == mix["voice"]
    assert (core.speaking.voice, core.speaking.speed) == (mix["voice"], 1.1)
    for wrong in ("nobody", "af_bella+", "af_bella(0)", "af_bella(0.0)+af_heart", "a b", "[pause]"):
        answer = client.put("/api/voice", json={"voice": wrong, "speed": 1}, headers=web)
        assert answer.status_code == 422, wrong
    assert core.speaking.voice == mix["voice"]


async def test_the_same_words_are_made_once_per_voice(core, monkeypatch):
    made = []
    fixture = core.tts.synthesize

    async def synthesize(text, voice, speed):
        made.append((text, voice, speed))
        return await fixture(text, voice, speed)

    monkeypatch.setattr(core.tts, "synthesize", synthesize)
    now: Priority = "now"
    for _ in range(2):
        await core.speaking.say("**Good** morning", now)
    assert made == [("Good morning.", "af_heart", 1.0)]
    await core.speaking.change("af_bella", 1.2)
    await core.speaking.say("Good morning", now)
    await core.speaking.say("Good morning", now, voice="af_heart", speed=1.0)
    assert made[1:] == [("Good morning.", "af_bella", 1.2)]


async def test_kept_speech_has_a_limit(core, monkeypatch):
    monkeypatch.setattr("sunny_os_core.speaking.KEEP_BYTES", 30_000)
    for word in ("one", "two", "three", "four", "five", "six"):
        await core.speaking.say(word, "now")
    kept = [text for _, _, text in core.speaking._kept]
    assert kept[-1] == "six." and "one." not in kept
    assert core.speaking._size == sum(len(s.audio) for s in core.speaking._kept.values()) <= 30_000


async def test_the_voice_list_is_asked_for_again_after_a_while(core, clock, monkeypatch):
    asked = []

    async def voices():
        asked.append(1)
        return ["af_heart"]

    monkeypatch.setattr(core.tts, "voices", voices)
    await core.speaking.voices()
    await core.speaking.voices()
    assert len(asked) == 1
    clock.advance(minutes=11)
    await core.speaking.voices()
    assert len(asked) == 2


@pytest.mark.parametrize(
    ("markdown", "said"),
    [
        ("## Today\n\nYou have **3 events**.", "Today. You have 3 events."),
        ("- milk\n- *eggs*\n", "milk. eggs."),
        ("1. Open Settings\n2. Press Save!", "1: Open Settings. 2: Press Save!"),
        ("- [x] Call Ana\n- [ ] Pay rent", "Done: Call Ana. Pay rent."),
        ("> [!note] Mind the gap", "Mind the gap."),
        ("See [the guide](https://example.com/a_(b)).", "See the guide."),
        ("At https://www.example.com/a/b?c=d now", "At a link to example dot com now."),
        ("In [[projects/Garden plan|the plan]] and [[notes/Ideas]]", "In the plan and Ideas."),
        ("Run `pnpm gen` with my_file_name", "Run pnpm gen with my_file_name."),
        ("2 \\* 3 is 6", "2 * 3 is 6."),
        ("Due 2026-12-18, 09:00–10:30", "Due December 18th, 2026, 09:00 to 10:30."),
        ("2026-13-40 is no day", "2026-13-40 is no day."),
        ("Inbox → Done, ~5 left ≥ 2", "Inbox to Done, about 5 left at least 2."),
        ("Sunny 🌞 day ✅", "Sunny day."),
        ("R&amp;D <b>now</b>[^1]", "R&D now."),
        ("[pause:300s] wait [voice:am_adam]", "pause:300s wait voice:am_adam."),
        # Cut in the middle of bold text, as a reply is while it is being written.
        ("This is **very", "This is very."),
        ("important** news.", "important news."),
        ("```python\nprint(1)\n```\nDone.", f"{CODE} Done."),
        ("```\nnever closed", CODE),
        # Inside a quote or a list item, and closed by the end of the quote.
        ("> Try:\n> ```js\n> const x = 5;\n> ```\n> Then go.", f"Try: {CODE} Then go."),
        ("> ```js\n> const x = 5;\nOutside now.", f"{CODE} Outside now."),
        ("1. ```sh\n   rm it\n   ```\n2. Rest", f"{CODE} 2: Rest."),
        ("- Run\n\n      ```\n      x\n      ```\n- Rest", f"Run. {CODE} Rest."),
        ("```\n> not a quote\n> ```\nstill code\n```\nOut.", f"{CODE} Out."),
        ("> | a | b |\n> | - | - |\n> | 1 | 2 |\n\nEnd.", f"{TABLE} End."),
        ("Use ```x``` here.\nAnd go on.", "Use x here. And go on."),
        ("```x``` is short.", "x is short."),
        ("Totals:\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd.", f"Totals: {TABLE} End."),
        ("![](files/a.png)", PICTURE),
        ("![A red door](files/a.png)", "A red door."),
        ("---\n\n***\n", ""),
        ("", ""),
    ],
)
def test_what_is_said_of_markdown(markdown, said):
    assert spoken(markdown) == said


@pytest.mark.parametrize(
    ("written", "said"),
    [
        ("Slept 7–8 h at 52 bpm", "Slept 7 to 8 hours at 52 beats per minute."),
        ("Slept 7h 1m", "Slept 7 hours 1 minute."),
        ("1 h, 1.5 h, a 20-min walk", "1 hour, 1.5 hours, a 20-minute walk."),
        ("72°F, 22 °C, turn 90°", "72 degrees Fahrenheit, 22 degrees Celsius, turn 90 degrees."),
        ("15 km/h for 5 km", "15 kilometers per hour for 5 kilometers."),
        ("A 6-ft desk, 6 ft wide", "A 6-foot desk, 6 feet wide."),
        ("1.5 TB at 120 MB/s", "1.5 terabytes at 120 megabytes per second."),
        ("Done in 30 s, like the 90s", "Done in 30 seconds, like the 90s."),
        # Letters after a number that are no unit.
        ("5G, B12 h, 10th, 3 hens, 4 high", "5G, B12 h, 10th, 3 hens, 4 high."),
        ("About $1.5M or $3k, not $5", "About 1.5 million dollars or 3 thousand dollars, not $5."),
        ("Call (212) 555-0134.", "Call 2 1 2, 5 5 5, 0 1 3 4."),
        ("Call +1 212-555-0134 or 555-0134", "Call 1, 2 1 2, 5 5 5, 0 1 3 4 or 5 5 5, 0 1 3 4."),
        ("Walk 500-1000 steps", "Walk 500-1000 steps."),
        ("2026-12-01 and 2026-12-11", "December 1st, 2026 and December 11th, 2026."),
        ("Fruit, e.g. figs", "Fruit, for example, figs."),
        ("Soon, i.e., at 9 a.m. today", "Soon, that is, at 9 a.m. today."),
        ("Read deploy/speech.md on TrueNAS", "Read deploy/speech dot md on True nass."),
        ("Version 0.1.15 at 192.168.1.10", "Version 0.1.15 at 192.168.1.10."),
        ("Go w/ Sam w/o Ana", "Go with Sam without Ana."),
    ],
)
def test_short_forms_are_said_in_full(written, said):
    assert spoken(written) == said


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
