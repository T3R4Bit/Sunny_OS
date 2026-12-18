# Blockers

What is needed from you to move each part from fixtures to real data. Put values in `.env` (local)
or `deploy/.env` (Docker host). Nothing here is committed.

Set `SUNNY_OS_FIXTURES=0` to use real sources. Any source left empty shows "Not configured" and
the rest of the app keeps working.

## Needed for real data

| # | Adapter | Exactly what to provide |
| --- | --- | --- |
| 1 | Hermes | Done on the Windows PC on 2026-11-28. A Docker host still needs the same token in `deploy/.env`. `HERMES_DASHBOARD_SESSION_TOKEN`: one random value of 32 characters or more (`python -c "import secrets; print(secrets.token_urlsafe(32))"`), set **both** on the Hermes TrueNAS app and in Sunny OS's env. `SUNNY_OS_HERMES_HOST` (or `HERMES_URL`) for port 9119. Hermes on `v0.23.4` or `v1.0.0` (it reported 0.23.3 on 2026-11-28). Check with `uv run core hermes-check`. |
| 2 | Calendar | `SUNNY_OS_ICS_URLS`: the secret iCal address of each calendar, comma separated. |
| 3 | Weather and pressure | `OPENWEATHER_API_KEY`, `SUNNY_OS_LAT`, `SUNNY_OS_LON`. Past days (up to 92) are filled from Open-Meteo, which needs no key. |
| 4 | Garmin | `GARMIN_EMAIL`, `GARMIN_PASSWORD`, `SUNNY_OS_GARMIN_TOKENSTORE` (a writable folder). If the account uses two-factor sign-in, the first login has to be done by hand once to fill the token store. The 365-day backfill runs once on the first sync. |
| 5 | Money | **Choose a source** (below). Until then: `SUNNY_OS_MONEY_CSV_DIR` with `accounts.csv` (name, kind, balance, as_of), `transactions*.csv` (date, account, merchant, category, amount; negative is money out) and optionally `holdings.csv` (symbol, name, quantity, value, cost_basis). |
| 6 | System metrics | `SUNNY_OS_METRICS_TARGETS`, for example `TrueNAS=http://host:9100/metrics,M-700=http://docker-host:9100/metrics,LLM=http://llm:9100/metrics,LLM/gpu=http://llm:9835/metrics`. Needs `node_exporter` on each host and `nvidia_gpu_exporter` on the GPU server, except where the target is the word `local` (this computer) or `hermes` (the machine Hermes runs on), which need nothing. |
| 7 | Research | `SUNNY_OS_RESEARCH_ALLOWLIST`: the hosts night research may fetch. Empty means nothing is fetched. |
| 8 | Vault | `SUNNY_OS_VAULT_PATH`: the Obsidian folder on the Docker host, writable by uid 10001. |

## Notifications

| What | Exactly what to provide |
| --- | --- |
| Key expiry dates (optional) | `SUNNY_OS_KEY_EXPIRY`, for example `weather=2027-01-31,hermes=2027-06-01`. |
| Home Assistant companion app | `SUNNY_OS_HOMEASSISTANT_URL`, `SUNNY_OS_HOMEASSISTANT_TOKEN` (a long-lived access token from your profile; it can do what that user can) and `SUNNY_OS_HOMEASSISTANT_NOTIFY` (the phone's `mobile_app_...` action). To send everything there set `SUNNY_OS_NOTIFY_ROUTES=info=homeassistant,important=homeassistant,wake=homeassistant`, or tick it in Settings. Allow critical alerts for the app on the phone. Not tried against a real server. |

Then restart core and use **Send test** in Settings.

## Speech and projects

| What | Exactly what to provide |
| --- | --- |
| Speech to text | A faster-whisper server with an OpenAI-style `/v1/audio/transcriptions` endpoint on this machine, the LAN or the tailnet. Set `SUNNY_OS_STT_URL`, and `SUNNY_OS_STT_MODEL` if it is not `Systran/faster-whisper-small`. |
| Text to speech | Kokoro-FastAPI (CPU image) as a TrueNAS custom app. Set `SUNNY_OS_TTS_URL`, and `SUNNY_OS_TTS_VOICE` for your blended voice. A server that needs an API key is not supported yet. |
| Project Wizard | `SUNNY_OS_PROJECTS_DIR`, an existing folder. On Docker set `SUNNY_OS_PROJECTS_PATH` to the host folder (writable by uid 10001) and `SUNNY_OS_PROJECTS_DIR=/projects`. For Hermes to open a new project, it must see the same folder. |
| Web search | Optional: your own SearXNG ([deploy/search.md](../deploy/search.md)), `SUNNY_OS_SEARCH_URL` and `SUNNY_OS_RESEARCH_ALLOWLIST`. |
| Mail | Reading, checking and the Mail page work on a sample mailbox. To read real mail, answer which account, and which model may see it ([mail-design.md](mail-design.md)). |

## Updates

| What | Exactly what to provide |
| --- | --- |
| Updates that download by themselves | Make the image public: GitHub, your profile, Packages, `sunny-os-core`, Package settings, Change visibility. Then run the install line from the README's "Updates" once in the TrueNAS shell |

## Assistants

| What | Exactly what to provide |
| --- | --- |
| Sunny in the workspace | An Assistant key, and four lines in Hermes's `config.yaml` ([deploy/assistants.md](../deploy/assistants.md)) |
| Sunny looking first and asking one question | Your go-ahead to add the skill in [deploy/hermes/figure-it-out](../deploy/hermes/figure-it-out/SKILL.md) to the live Hermes |
| Claude on your computers | An Assistant key and one `claude mcp add` command, in the same file |
| Claude on the web and phone | Opening one port to the internet with Tailscale Funnel, after checking that nothing else is on it. Steps in the same file |

## Decisions for you

**Money source.** All are read-only for Sunny OS.

| Option | What it is | Trade-off |
| --- | --- | --- |
| Actual Budget | Self-hosted budgeting; SimpleFIN bank sync built in | Best if you want to budget too. Its API is a Node library, so the adapter needs a small sidecar. |
| Firefly III | Self-hosted finance manager with a REST API | Simplest adapter (HTTP with a personal access token). Bank import is a separate component. |
| SimpleFIN Bridge | Paid aggregator with a plain read-only HTTP feed | No server to run and read-only by design. A third party holds the bank connection, and there are no categories. |
| Stay on CSV | Manual exports | Nothing leaves your machines. Manual work. |

**Timezone.** Default is `America/New_York`, taken from this PC. Confirm `SUNNY_OS_TIMEZONE`.

**Pi model.** Which Raspberry Pi is `pi-display` (`cat /proc/device-tree/model`)? The kiosk is
built for a Pi 3B (about 905 MB usable) and the script switches to low-memory flags under 1.5 GB.
It has not run on a Pi.

**Tasks.** v0 keeps its own task list. Say if tasks should come from somewhere else.

**Ideas.** What should produce the IDEAS cards in the morning debrief? No night job is specified to.

**Where core runs.** TrueNAS (default) or `docker-host`, and Tailscale Serve or Nginx Proxy
Manager (`deploy/https.md`).

## Reference material I could not read

`T3R4Bit/Sunny` is private, so `SUNNY_COMPLETE_REBUILD_GUIDE.md` (parts 12, 14, 16, 18) was not
read; sections 4 to 6 of the spec were used. Send those parts if the sleep rules or the Sunny
Readiness formula should match the original.

## Only you can do

- iPhone: build the four automations in `docs/ios-shortcuts.md` and keep Tailscale connected.
- Pi: run `deploy/pi-kiosk.sh` and sign in once with a kiosk token.
