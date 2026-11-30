# Sunny OS initialize this repo and build v0

You are initializing and building the first working version of Sunny OS. It is my personal command center for Sunny, my assistant, which runs on Hermes Agent (Nous Research) on my homelab. This repo is empty except for this prompt.

Do not stop at scaffolding or a plan. Build v0 end to end, run it, test it, fix what fails, and commit it. When you need something only I can give (credentials, a choice between options), write it in `docsBLOCKERS.md` and keep building everything else.

---

## 0. Ground rules

- Save this prompt verbatim as `docsSPEC.md`. It is the source of truth.
- Create `AGENTS.md` (how to work in this repo commands, layout, conventions, the rules in this section) and a `CLAUDE.md` that only says `See AGENTS.md`.
- Keep three living docs and update them as you go
  - `docsPROGRESS.md` milestones and their status.
  - `docsDECISIONS.md` one entry per non-obvious choice (decision, why, alternatives considered).
  - `docsBLOCKERS.md` what you need from me, each with the exact value or decision required.
- Commit after each milestone with a clear message. Never commit secrets; ship `.env.example` files.
- Do not invent Hermes API shapes. Read the Hermes source at a pinned tag (github.comNousResearchhermes-agent, v0.23.4 or the newest stable). Record every endpoint, WebSocket message and RPC you depend on in `docshermes-contract.md`, with file paths and line numbers.
- Every external source sits behind an adapter interface with a fixture implementation. With `SUNNY_OS_FIXTURES=1` the whole app must run and demo with zero real credentials.

## 1. Context

- Owner Keaton, the single user. Devices Windows desktop and laptop, iPhone, a Raspberry Pi desk display (tailnet name `sunny-companion`).
- Homelab
  - TrueNAS SCALE `CaliOP-HOMELAB` on the Tailscale tailnet `wahoo-sidewinder` (MagicDNS on). Nothing is exposed publicly.
  - Hermes Agent runs as a TrueNAS app. Its dashboardbackend is on port 30433 with basic auth.
  - Hermes projects live under `mnttankprojectsareaproject`. Profiles `default`, `school`, `finance`.
  - Also on the tailnet `sunshine-m700`, a Docker host that ran Sunny V2.
- Sunny is the assistant persona. Earlier versions are reference material port behavior and lessons, not code wholesale.
  - `T3R4BitProject-SUNNY_V1` (public) `sunny_codecomponentsdebrief.py`, `briefing.py`, `checkin.py`, `day_boundary.py`.
  - `T3R4Bitproject-sunny_v2` (public) `deploypi-kiosk.sh` (cage + Chromium kiosk), plus the AGENTS.md, DECISIONS.md and PROGRESS.md conventions.
  - `T3R4BitSunny` (private) `SUNNY_COMPLETE_REBUILD_GUIDE.md`, Parts 12 (sleep state), 14 (health), 16 (reports and briefings) and 18 (frontend). If you can't access it, sections 4 to 6 below summarize what you need.

## 2. Architecture

```
appsweb      React + TypeScript + Vite. The entire UI one codebase, three targets.
appsdesktop  Tauri 2 shell around appsweb (Windows first). Rust side handles the OS keychain,
              idlelocksleepresume events, the tray, and the single connection to core.
appscore     Python 3.12 + FastAPI service on the homelab (Docker). Backend-for-frontend auth,
              Hermes proxy, sleepwake engine, debriefs, ingest adapters, scheduler, event bus.
packagesui   Design tokens (one file), glass primitives, widget kit, chart kit.
packagesapi  TypeScript client generated from core's OpenAPI schema, plus WebSocket event types.
deploy       docker-compose for core (TrueNAS app or Portainer stack), Pi kiosk script, HTTPS notes.
```

Targets

- Desktop (Tauri) the full app.
- Web the same build, served by core over Tailscale HTTPS. Full app minus OS features.
- Pi kiosk (route `kiosk`) Dashboard and Observer only, touch-first, read-only scope plus the sleep toggle. No backdrop blur, Canvas2D only, a tight memory budget. A Pi 3B has about 905 MB usable, so confirm the Pi model in BLOCKERS.md.

Rules

- Clients talk only to core. Core holds the Hermes credentials, which never reach any client.
- Core talks to Hermes through a `HermesAdapter` (real and fixture implementations) over HTTP and `apiws`.
  - Use Hermes's session-token auth `HERMES_DASHBOARD_SESSION_TOKEN` on the Hermes side, `Authorization Bearer` from core.
  - Every LLM call goes through Hermes. Never call model providers directly.
- One WebSocket from each client to core carries all live data widget deltas, agent events, state changes. Clients never poll per widget; core polls or ingests, then pushes deltas.
- Storage SQLite (WAL mode) in core for state, events, metrics and debriefs. Debriefs are also exported as markdown to a vault path from env (Obsidian-compatible).
- Deploy target core runs in Docker next to Hermes on TrueNAS by default; `sunshine-m700` also works. Make it one env var.

## 3. Pages

Sidebar order
- Main Dashboard, Debrief, Observer
- Sections Projects, Money, Health, Chats
- Settings at the bottom

The command palette (Ctrl K) reaches every page and action.

### 3.1 Dashboard (built to stay open all day)

- Layout the top is a widget grid that fills exactly one screen. Scrolling down reveals Deep Stats full-width chart sections with more detail.
- Widget system
  - Registry each widget declares `id`, `title`, `sizes` (S = 1x1, M = 2x1, L = 2x2), `dataKey`, `staleAfterMs`, `lite` (Pi-safe) and `component`.
  - Grid 12 columns on desktop, 6 on tablet and Pi, 2 on phone.
  - Edit mode toggled with a button or `E`. Drag to rearrange, resize via size presets. Layout is saved per device in core.
  - Independent failure each widget degrades on its own. If its source is down it shows the last value plus stale since hhmm. The whole dashboard never blanks.
  - First paint from a local cache (IndexedDB) in under 300 ms, then live deltas.
- v0 widgets
  - Clock and logging day (5 a.m. day boundary)
  - Sleep state, with toggle
  - Next events
  - Tasks
  - Agent status (live session and current tool)
  - Approvals queue
  - Readiness
  - Weather and barometric pressure
  - Money snapshot (read-only)
  - Warren trading bot P&L (read-only)
  - System health (TrueNAS, M-700, local LLM server GPUs)
  - Project activity
- Deep Stats sections
  - Sleep 30 days of duration, quality and readiness.
  - Agent runs, tokens, tool success rate, cost per day.
  - Money spend by category this month vs last, upcoming bills.
  - Projects sessions and commits per project per week.
  - Infrastructure CPU, RAM and GPU history.

### 3.2 Debrief

- Two modes, Morning and Night. The page opens to whichever applies (section 4), and past debriefs are browsable by date.
- Morning debrief port the V2 format. Scannable, monospace labels, no narrative, no emoji, no greeting.
  ```
  SLEEP        7h12  quality 81  readiness 74
  OVERNIGHT    5 jobs ran · research topic, 14 sources [report]
  IDEAS        idea - why [approve] [dismiss]
  SUGGESTED    Thu 1500-1800  FSAE CAD block [approve] [dismiss]
  TODAY        0930  ACCT 2100 · 1200-1500 free
  TASKS        [ ] task - due Fri
  MONEY        bills due this week · unusual charges
  PENDING      2 extracted facts to confirm
  ISSUES       none
  ```
  Every actionable line is a card with approvedismiss, and revert wherever something was changed.
- Night debrief three parts, in order.
  1. Recap done today, still pending, tomorrow's calendar, tomorrow's weather, today's wellness numbers.
  2. Check-in a question framework stored per logging day, starting with migraine yesno, sleep quality, mood and soreness. One tap per answer. An unanswered question is a missing row, never a default.
  3. Brain dump (port V1 `debrief.py`)
     - I type or talk; Sunny asks at most 2 questions (zero when the dump is already clear).
     - It then proposes Facts and Tasks as two separate lists.
     - Nothing is filed until I confirm.
- Generation
  - Deterministic sections come straight from data. The LLM (through Hermes) is used only to summarize the dump and the research lines.
  - The morning debrief is prewarmed about 10 minutes before the known wake alarm and reused if it is 15 minutes old or less (V1 rule).
  - An explicit request wins good morning at 2 a.m. returns the morning debrief.
  - Night mode becomes the default view after 1830.
  - If sleep mode never started overnight, the morning debrief says so and offers to run the night jobs now.

### 3.3 Observer (passive, ambient view of the agent)

- A full-screen visualization of what the agent is doing, built for the Pi or a second monitor. It is an original HUD design do not copy any film or franchise UI.
- Layout a central core (Sunny) drawn as layered translucent rings, surrounded by nodes for active projects and profiles.
- Each agent event becomes motion
  - Session start its project node lights up and a ring segment opens.
  - Tool call a pulse travels from the core to the node. Pulse length and brightness follow the call's duration.
  - File write or git commit the node emits a short burst.
  - Approval needed the node pulses yellow until it is resolved.
  - Error a magenta flare, plus an entry in the ticker.
  - Scheduled job an orbit marker that reaches the node at its run time.
- Text a bottom ticker shows the last 6 events in monospace (time · project · action). Top-right shows sleep state and gateway latency.
- SLEEPING state everything slows to a breathing idle, with no flashes.
- Renderer behind one `ObserverRenderer` interface, with a WebGL (PixiJS) implementation and a Canvas2D one for the Pi.
  - Frame rate 60 fps on desktop; 30 fps on the Pi with a reduced particle budget.
  - With `prefers-reduced-motion`, switch to a static list view.
- Data driven by core's event stream. Fixture mode replays a recorded event log so it can be demoed.

### 3.4 Projects

- Hermes projects grouped by profile.
- Per project sessions, board, git status, changed files, worktree lanes, and an AGENTS.md preview.
- New session in project and inline approvals.
- Data comes from Hermes (`projects.tree`, `apichatworkspaces`, sessions) through core.

### 3.5 Money (read-only, hard rule)

- Contents accounts overview, spend by category, subscriptions and recurring charges, upcoming bills, unusual-charge flags, investments, and Warren P&L and positions.
- No write path there is no code that moves money, places orders or changes accounts.
  - `MoneyAdapter` exposes read methods only.
  - Add a test that fails if any write method or non-GET call appears in the money module.
- Data source (undecided) ship a fixture adapter and a CSV import adapter. List candidate self-hosted sources (Actual Budget, Firefly III, SimpleFIN Bridge) in BLOCKERS.md for me to choose.
- Visibility money data needs the `financeread` scope and never appears on the Pi or in kiosk mode.

### 3.6 Health

- Sources
  - Garmin via the `garminconnect` library pulled twice daily, never polled, plus a one-time 365-day backfill guarded by a persisted marker.
  - Check-in answers from the night debrief.
  - Barometric pressure from OpenWeatherMap, captured daily because a missed day can't be backfilled.
- Signals sleep duration and quality, readiness, stress, body battery, resting HR, VO2 max trend, training load. No macros.
  - Readiness port Sunny Readiness, a composite score with visible, env-tunable weights.
- Hints output is data plus factual hints, never prescriptions.
  - A test fails if any hint string contains should, ! or an emoji.
  - Hints never appear on the first screen of the morning debrief and are never pushed.
- Correlation views migraine vs sleep, and migraine vs pressure swings.

### 3.7 Chats

- General Hermes sessions not tied to a project list, search, pin, rename, move to a project.
- Streaming chat with collapsible tool cards and inline approvals; `@` attaches server files.

## 4. Sleepwake detection (core module `sleep`)

States AWAKE, SLEEPING, CANT_SLEEP, plus a transitional WAKING that lasts until the morning debrief is opened or 60 minutes pass. These follow V2 Part 12

- AWAKE normal operation.
- SLEEPING
  - Zero notifications; ALERTs queue instead of pushing.
  - Night jobs run (section 5) and a sleep report is compiled for the morning debrief.
- CANT_SLEEP awake behavior with a forced dim UI; it pre-runs the cheap night jobs.

The old system changed state only by toggle or voice. Sunny OS adds automatic detection by signal fusion. Manual input always wins.

 Signal  Source  Role 
---------
 Manual UI toggle, chat or voice (going to bed, good night, can't sleep, I'm awake, good morning)  any client  Authoritative, immediate 
 iPhone Sleep Focus onoff  iOS Shortcuts automation → `POST signals`  Strong 
 Wake-up alarm stopped or snoozed  iOS Shortcuts automation  Strong (wake) 
 Desktop idle, lock, unlock, sleep, resume  Tauri on both PCs (Windows `GetLastInputInfo`, WTS session notifications, power broadcast events)  Medium 
 Chat or app activity  core  Medium 
 Pi touch  kiosk  Weak 
 Time prior  bedtime and wake windows learned from history  Weak 
 Garmin sleep startend  after watch sync  Retroactive correction of recorded times only, never live state 

Rules

- Scoring a weighted score with hysteresis and a minimum dwell time.
- Auto-sleep only after a 10-minute confirm window (Sleeping Night mode in 10 min. Cancel), shown on the desktop and the Pi.
- Auto-wake on wake alarm stopped, or Sleep Focus turned off, after 0400.
- Can't sleep more than 5 minutes of activity while SLEEPING, between 0000 and 0500, proposes CANT_SLEEP.
- Day boundary 5 a.m. (port V1 `day_boundary.logging_day`). Check-ins, sleep and debriefs file against the logging day.
- Audit every transition is logged with the signals and the score that caused it. A Sleep panel in Settings shows the log and lets me correct entries; corrections feed the time prior.
- Signal endpoint
  - Per-device tokens with the `signalswrite` scope only.
  - Rate limited and Tailscale-only.
  - Write `docsios-shortcuts.md` with step-by-step automations for Sleep Focus onoff and the wake-up alarm, including the note that Tailscale must be connected on the iPhone.
- Missed night if nothing was detected or toggled overnight, no night jobs run, and the morning debrief says so.

Tests table-driven scenarios on a fake clock.
- Normal night.
- Late night with the PC left open.
- Can't sleep at 2 a.m.
- Sleep Focus never turned on.
- Alarm snoozed twice.
- A 1500 nap that must not trigger SLEEPING.

## 5. Night jobs (only while SLEEPING; agent work goes through Hermes)

1. Retry pending session summaries.
2. Consolidate context for each project touched today.
3. Health analysis of the last 24 hours.
4. Up to 3 queued research topics.
5. Self-check errors, tool failure rates, sync conflicts, broken links.
6. Sleep report, which feeds the morning debrief.

Restrictions while sleeping

- Each job has its own time and spend budget, and night jobs have a separate spend sub-budget so overnight work can't eat the day's budget.
- No new tool creation.
- No outbound writes no pushes, no messages, no git push.
- Research fetches only from an allowlist, with a hard cap per job.

## 6. Design system Paper Sunrise

The brand kit in `brand/` is the source. It replaced the earlier dark glass palette on 2026-11-29.

- Mood dark mode only for v0. Flat navy layers, paper text, hard edges.
- Base near-black navy (`#0A0F1C` to `#10182B`), with a raised navy `#17223B` for the sidebar and menus. No gradients beyond that lift, no grain, no glow.
- Panels
  - 4–8% paper fill and a 1 px hairline border.
  - One short orange cut on the top edge, slanted like the S.
  - Backdrop blur of 16–24 px, on top-level panels only, never nested.
  - Hard-edged corners, radius 6 px or less.
- Accents, semantic use only
  - Orange `#ee6a2c` Sunny, live state, data, and highlights: primary buttons, selection, focus.
  - Gold `#f6a21e` waiting for you.
  - Red `#ff8a80` alerts, volatility, finance.
  - Derive text-safe tints and verify WCAG AA contrast on the navy grounds.
- Type Geist for UI and Geist Mono for data, times and logs, self-hosted with no font CDN. No Inter, and no default system-font look.
- Motion 120–200 ms, transform and opacity only. Numbers tick; panels don't bounce. Respect `prefers-reduced-motion`.
- Copy no emoji and no placeholder greetings. Empty states state facts (No sessions in this project.).
- Tokens all in `packagesuitokens.ts`, with generated CSS variables so I can hand-tune them.
- Glass performance at most 4 backdrop-filter layers on screen at once. The Pi and lite builds replace blur with solid translucent fills.

## 7. Speed, smoothness, security

Budgets (checked in CI where possible)

- Desktop cold start under 1 s.
- Dashboard first paint from cache under 300 ms.
- Input-to-paint under 50 ms.
- 60 fps scrolling and Observer on desktop; 30 fps Observer on the Pi.
- Initial web JS under 250 KB gzipped (route-split the charts and the Observer).

Smoothness

- Virtualize long lists.
- Stream chat tokens into the current message only; never re-render the whole thread.
- Optimistic UI for sends and toggles.
- Skeletons, not spinners.

Security

- Network Tailscale-only, with HTTPS from Tailscale certs (via Nginx Proxy Manager or Tailscale Serve). Core rejects non-tailnet source IPs by default.
- Auth per-device tokens with scopes `read`, `chat`, `approve`, `financeread`, `signalswrite` and `kiosk`, revocable in Settings.
  - Desktop keeps its token in the OS keychain via Tauri.
  - Web uses an httpOnly, Secure, SameSite=Strict cookie.
  - The Pi gets `read` + `kiosk` + the sleep toggle only.
- Agent output is untrusted
  - Render markdown through a sanitizer, with no raw HTML.
  - Strict CSP no inline scripts, no remote origins.
  - External links open only after a confirmation.
- Data stays home health and finance data never leave the homelab. No telemetry or analytics. Logs redact amounts and tokens.
- Future plugins (Hermes marketplace support) sandboxed iframes with a postMessage API, never same-origin.
- Dependencies lockfiles, `pip-audit` and `npm audit` in CI, and the Hermes contract pinned to a tag.

Not in v0 voice capture (keep a `VoiceAdapter` interface; when it is built, the audio pipeline runs in an isolated child process under a supervisor, per V2), light mode, mobile app packaging.

## 8. Build order (do all of it)

- M0 Repo
  - Monorepo with pnpm workspaces and uv for Python.
  - Lint and format (Biome, Ruff), typecheck, tests (Vitest, pytest).
  - GitHub Actions CI, pre-commit hooks, and the docs files from section 0.
- M1 Core skeleton FastAPI, SQLite, auth and scopes, the WebSocket event bus, an OpenAPI-generated `packagesapi` client, fixture mode.
- M2 UI shell tokens, glass primitives, sidebar, routes for all 7 pages plus `kiosk`, command palette.
- M3 Dashboard widget registry, grid with edit mode, the 12 widgets on fixtures, Deep Stats charts.
- M4 Sleepwake engine the signals endpoint, `docsios-shortcuts.md`, scenario tests.
- M5 Debrief morning and night generation, check-ins, the brain-dump flow (fake LLM in fixture mode), prewarm, history.
- M6 Observer both renderers, event-replay fixtures, the reduced-motion fallback.
- M7 Projects and Chats the real `HermesAdapter` per the contract file, plus fixtures; streaming chat and approvals.
- M8 Money and Health both pages on fixtures, the read-only guard test, the health-hint test.
- M9 Shells and deploy
  - Tauri desktop shell keychain, idlelocksleepresume signals, tray.
  - Pi kiosk script, adapted from V2 `deploypi-kiosk.sh`.
  - docker-compose for core.
- M10 Verify
  - Run everything in fixture mode and open every page with Playwright.
  - Save screenshots to `docsscreenshots`.
  - Measure the budgets and fix anything that fails.
  - Write a README with run and deploy steps.

## Definition of done for v0

- `docker compose up` (or `pnpm dev` + `uv run core`) runs the full app on fixtures with no credentials.
- All tests pass; typecheck and lint are clean.
- Playwright screenshots exist for all 7 pages and `kiosk`.
- The sleep scenario tests, the money read-only test and the health-hint test all pass.
- `docsBLOCKERS.md` lists exactly what you need from me to switch each adapter to real data.

Start now with M0.
