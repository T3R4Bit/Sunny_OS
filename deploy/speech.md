# Speech services on TrueNAS (plan)

Not installed yet. Core runs no audio of its own: it calls two OpenAI-style servers
(`apps/core/src/sunny_os_core/adapters/voice.py`). Both go in **one TrueNAS custom app**, separate
from Sunny OS and Hermes, so it can be restarted or removed on its own.

| Service        | Image                                           | Port |
| -------------- | ----------------------------------------------- | ---- |
| Text to speech | `ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0`     | 8880 |
| Speech to text | `ghcr.io/speaches-ai/speaches:0.9.0-rc.3-cpu`   | 8000 |

Both tags were present on ghcr.io on 2026-12-07. Speaches has only release candidates for 0.9.

## Install

TrueNAS: Apps, Discover Apps, Custom App, Install via YAML. Name it `sunny-speech`.

```yaml
services:
  tts:
    image: ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0
    restart: unless-stopped
    ports:
      - "100.123.58.119:8880:8880"
    security_opt:
      - no-new-privileges:true
  stt:
    image: ghcr.io/speaches-ai/speaches:0.9.0-rc.3-cpu
    restart: unless-stopped
    ports:
      - "100.123.58.119:8000:8000"
    environment:
      WHISPER__INFERENCE_DEVICE: cpu
      WHISPER__COMPUTE_TYPE: int8
      # Speaches is set to fetch this at start and keep it loaded.
      PRELOAD_MODELS: '["Systran/faster-whisper-small"]'
      STT_MODEL_TTL: "-1"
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

**Neither server asks for a password** (core cannot send one yet), so anyone who can reach the
ports can use them. Keep them off the internet.

## Point core at it

```sh
SUNNY_OS_STT_URL=http://caliop-truenas.wahoo-sidewinder.ts.net:8000
SUNNY_OS_TTS_URL=http://caliop-truenas.wahoo-sidewinder.ts.net:8880
SUNNY_OS_STT_MODEL=Systran/faster-whisper-small
SUNNY_OS_TTS_VOICE=af_heart
```

## Order

1. Install the app and wait for the first model download.
2. From a tailnet device, `/v1/models` on each port must return a list.
3. Round trip from the Windows PC: speak a sentence through core's adapter, transcribe the result,
   compare. Time both; this decides whether CPU is fast enough.
4. Pick the voice. Kokoro-FastAPI takes weighted blends such as `af_bella(2)+af_heart(1)` in
   `SUNNY_OS_TTS_VOICE`.
5. Set the URLs where core runs.

## Not covered

- Microphone capture and a voice screen are not built; this only makes the two servers available.
- Home Assistant's Assist pipeline speaks Wyoming, not these HTTP endpoints. It needs its own
  decision later.
- A GPU build, sentence-by-sentence streaming and phrase caching (see `docs/PLAN.md`, Voice).
