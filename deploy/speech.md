# Speech service on TrueNAS (plan)

Not installed yet. Core runs no audio of its own: it calls OpenAI-style servers
(`apps/core/src/sunny_os_core/adapters/voice.py`). One container does both jobs:
[Speaches](https://github.com/speaches-ai/speaches), which runs faster-whisper for speech to text
and Kokoro for text to speech. It is its own TrueNAS custom app, separate from Sunny OS and Hermes.

Image `ghcr.io/speaches-ai/speaches:0.9.0-rc.3-cpu`, present on ghcr.io on 2026-12-07. 0.9 has only
release candidates.

**What one container gives up:** it accepts only Kokoro's built-in voices, not blends such as
`af_bella(2)+af_heart(1)`, so the original voice in `docs/PLAN.md` is not possible with it. Core
also treats one address as one server, so speaking and transcribing wait for each other. If either
matters later, add Kokoro-FastAPI as a second service and point `SUNNY_OS_TTS_URL` at it.

## Install

TrueNAS: Apps, Discover Apps, Custom App, Install via YAML. Name it `sunny-speech`.

```yaml
services:
  speech:
    image: ghcr.io/speaches-ai/speaches:0.9.0-rc.3-cpu
    restart: unless-stopped
    ports:
      - "100.123.58.119:8000:8000"
    environment:
      WHISPER__INFERENCE_DEVICE: cpu
      WHISPER__COMPUTE_TYPE: int8
      # Downloaded at start.
      PRELOAD_MODELS: '["Systran/faster-whisper-small","speaches-ai/Kokoro-82M-v1.0-ONNX-int8"]'
      # Once loaded, keep them in memory.
      STT_MODEL_TTL: "-1"
      TTS_MODEL_TTL: "-1"
    volumes:
      - models:/home/ubuntu/.cache/huggingface/hub
    security_opt:
      - no-new-privileges:true
volumes:
  models:
```

`100.123.58.119` is `caliop-truenas` on the tailnet. If the app will not start because that address
cannot be bound (Tailscale running inside its own container can cause this), use the host's LAN
address instead. Do not drop the address: that publishes on every interface.

**The server asks for no password** (core cannot send one yet), so anyone who can reach the port can
use it. Keep it off the internet.

## Point core at it

```sh
SUNNY_OS_STT_URL=http://caliop-truenas.wahoo-sidewinder.ts.net:8000
SUNNY_OS_TTS_URL=http://caliop-truenas.wahoo-sidewinder.ts.net:8000
SUNNY_OS_STT_MODEL=Systran/faster-whisper-small
SUNNY_OS_TTS_MODEL=speaches-ai/Kokoro-82M-v1.0-ONNX-int8
SUNNY_OS_TTS_VOICE=af_heart
```

## Order

1. Install the app and wait for the model downloads.
2. From a tailnet device, `http://caliop-truenas.wahoo-sidewinder.ts.net:8000/v1/models` must return
   a list.
3. Round trip from the Windows PC: speak a sentence through core's adapter, transcribe the result,
   compare. Time both; this decides whether CPU is fast enough. If speech is slow, try
   `speaches-ai/Kokoro-82M-v1.0-ONNX` (not int8) in both places.
4. Pick a built-in voice.
5. Set the URLs where core runs.

## Not covered

- Microphone capture and a voice screen are not built; this only makes the server available.
- Home Assistant's Assist pipeline speaks Wyoming, not these HTTP endpoints. It needs its own
  decision later.
- A GPU build, sentence-by-sentence streaming and phrase caching (see `docs/PLAN.md`, Voice).
