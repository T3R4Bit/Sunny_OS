# Sunny's voice and ears on TrueNAS

Not installed yet. Core makes no sound and hears nothing itself: it calls two small servers on your
own network, and nothing said leaves it.

| Part | Server | Does |
| --- | --- | --- |
| Voice | [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI) 0.10.0 | Turns Sunny's replies into speech. It can mix its voices, which is how Sunny gets one of its own |
| Ears | [Speaches](https://github.com/speaches-ai/speaches) 0.9.0-rc.3 | Writes down what you dictate, with faster-whisper. 0.9 has only release candidates |

Either works without the other. Both run on the processor, so no graphics card is needed. The voice
is a 1.5 GB download with its model inside. The ears fetch theirs at the first start.

Both addresses and settings here were read from each project's source at those versions. Neither
server has been run with Sunny OS yet.

## Install

1. Make a key, which keeps other devices on your network from using the servers:

   ```sh
   openssl rand -hex 24
   ```

2. In TrueNAS: Apps, Discover Apps, Custom App, Install via YAML. Name it `sunny-speech` and paste
   this with the key in both places:

   ```yaml
   services:
     voice:
       image: ghcr.io/remsky/kokoro-fastapi-cpu:v0.10.0
       restart: unless-stopped
       ports:
         - "100.64.0.10:8880:8880"
       environment:
         API_KEYS: '["YOUR-KEY"]'
         # The model is in the image, so it needs no internet.
         DOWNLOAD_MODEL: "false"
         HF_HUB_OFFLINE: "1"
         # What is said stays out of the log.
         API_LOG_LEVEL: WARNING
         # Parts Sunny OS does not use.
         ENABLE_WEB_PLAYER: "false"
         ENABLE_WEBSOCKET_TTS: "false"
         ENABLE_SSML: "false"
         ENABLE_VOICE_TAGS: "false"
       security_opt:
         - no-new-privileges:true
     ears:
       image: ghcr.io/speaches-ai/speaches:0.9.0-rc.3-cpu
       restart: unless-stopped
       ports:
         - "100.64.0.10:8000:8000"
       environment:
         API_KEY: YOUR-KEY
         WHISPER__INFERENCE_DEVICE: cpu
         WHISPER__COMPUTE_TYPE: int8
         # Downloaded at the first start, then kept.
         PRELOAD_MODELS: '["Systran/faster-whisper-small"]'
         STT_MODEL_TTL: "-1"
       volumes:
         - models:/home/ubuntu/.cache/huggingface/hub
       security_opt:
         - no-new-privileges:true
   volumes:
     models:
   ```

   `100.64.0.10` is the NAS on the tailnet. If the app will not start because that address cannot be
   bound (Tailscale running inside its own container can cause this), use the host's LAN address. Do
   not drop the address: that publishes on every interface.

3. Where core runs, add these to its settings and restart it:

   ```sh
   SUNNY_OS_TTS_URL=http://nas.example.ts.net:8880
   SUNNY_OS_STT_URL=http://nas.example.ts.net:8000
   SUNNY_OS_SPEECH_KEY=YOUR-KEY
   ```

4. In Sunny OS, Settings, Connections should show **Text to speech** and **Speech to text** as
   connected. Then Settings, Voice: pick a voice, mix in a second one, press **Hear it**, and save.

## If something is off

| What you see | What to do |
| --- | --- |
| "refused the key" | `SUNNY_OS_SPEECH_KEY` differs from the key in the app |
| The first words come late | Time a sentence with **Hear it**. The voice starts when the first sentence is made, so a slow processor shows there. A computer with an NVIDIA card can run the voice instead, with the image `kokoro-fastapi-gpu` |
| No **Voice** button in Chats on a phone | Browsers only give a page the microphone over HTTPS ([https.md](https.md)). Listening to replies works without it |
| The voice changed after an update | It should not: the version is pinned, and with it the voices a mix is made of |

## One server for both

Speaches can speak as well, with Kokoro's built-in voices but no mixes. Point both addresses at it,
add `speaches-ai/Kokoro-82M-v1.0-ONNX-int8` to `PRELOAD_MODELS`, and set `SUNNY_OS_TTS_MODEL` to
that name. Speaking and writing down then wait for each other.

## Not covered

- Talking hands free: you press Voice, speak, and send.
- Home Assistant's Assist pipeline speaks Wyoming, not these addresses. It needs its own decision.
