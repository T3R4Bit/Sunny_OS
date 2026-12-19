# Progress

v0 is built and runs on fixtures. Nothing has been connected to a real service yet.

| Milestone | Scope | Status |
| --- | --- | --- |
| M0 | Repo, tooling, CI, pre-commit, docs | Done |
| M1 | Core, auth and scopes, event bus, API client, fixtures | Done |
| M2 | Tokens, glass kit, sidebar, routes, command palette | Done |
| M3 | Widget registry, grid and edit mode, 12 widgets, Deep Stats | Done |
| M4 | Sleep/wake engine, signals endpoint, iOS guide, scenarios | Done. iPhone automations not tried |
| M5 | Debriefs, check-in, brain dump, prewarm, history | Done on the fake model |
| M6 | Observer, WebGL and Canvas2D, reduced motion | Done. Not run on a Pi |
| M7 | Projects, Chats, Hermes adapter | Done. Adapter not run against a real Hermes |
| M8 | Money and Health | Done on fixtures |
| M9 | Tauri shell, Pi script, compose | Done. See "Not verified" |
| M10 | Verification, screenshots, budgets, README | Done |

## Verification (2026-11-27, Windows 11, i7-1365U)

| Check | Result |
| --- | --- |
| Lint (Biome, Ruff), typecheck (tsc, mypy) | Clean |
| Python tests | 82 pass, including the sleep scenarios, money read-only guard and health-hint test |
| TypeScript tests | 26 pass |
| Rust tests | 4 pass |
| Playwright against `uv run core` | 32 pass; no console or CSP errors |
| Docker Compose on fixtures | Image builds, container healthy; page and flow tests passed against it |
| Desktop app against a fixture core | Sign-in, 12 widgets, socket, chat streaming and sign-out pass; token not found in webview storage or cookies |
| Real mode with no credentials | Starts; each missing source reads "Not configured" or unavailable; fixture sign-in is refused |
| `pnpm audit`, `pip-audit` | No known vulnerabilities |

After the rename on 2026-11-28, lint, typecheck, all Python, TypeScript and Rust tests, Clippy, the
32 Playwright tests, the installer build and the desktop smoke test passed again. The Docker image
was not rebuilt (Docker Desktop would not start), and cold start was not measured again.

## Foundation phase (2026-11-29, fixtures only)

| Piece | Status |
| --- | --- |
| Capability registry and Settings panel | Done |
| Notify channel: ntfy, Discord, fixtures | Done. No real message sent |
| Alarms and reminders | Done |

| Check | Result |
| --- | --- |
| Lint, typecheck, web build, `pnpm budgets` (91.8 KB) | Pass |
| Python tests | 259 pass |
| TypeScript tests | 29 pass |
| Playwright, installed Chrome | All 38 pass. Run in groups, the runner exits cleanly; see below |
| Rust, Docker, desktop, `pnpm audit`, CI | Not run |

**Playwright hang on Windows.** A whole `pnpm e2e` run passed all 38 tests and then waited until the
timeout. The runner was removing the browser's temporary profile: the files stayed listed but could
not be opened, although their permissions allow it, and no browser process was left. Short runs
clean up in under a second. It happens with Edge and Chrome. ESET and Windows Defender are installed;
a scanner holding deleted files would explain it, but that is not proven. Until it is, run
`e2e/budgets.spec.ts`, `e2e/flows.spec.ts` and `e2e/pages.spec.ts` (in `-g` groups) separately,
each under a timeout. Leftover `playwright_chromiumdev_profile-*` folders in `%TEMP%` can be deleted.

## Assistant, foundation and Garmin check (2026-11-29, fixtures only)

| Piece | Status |
| --- | --- |
| Ask page: honest fallback grounded in the docs | Done |
| Project Wizard | Done, text only |
| Network map | Done |
| Local speech to text and text to speech | Adapters and routes done. No real server tried |
| Garmin daily check | Done. No real Garmin data |
| Mail | Designed only ([mail-design.md](mail-design.md)) |

| Check | Result |
| --- | --- |
| Lint, typecheck, web build, `pnpm budgets` (91.8 KB) | Pass |
| Python tests | 366 pass |
| TypeScript tests | 31 pass |
| Playwright, installed Chrome | `assistant` 4 and `flows` 16 pass after merging `main`; `pages` 19 and `budgets` 5 passed before it, and the 3 pages that changed passed again after it |
| Rust, Docker, desktop, `pnpm audit` | Not run |

## Shopping, research search and mail (2026-12-08, fixtures only)

| Piece | Status |
| --- | --- |
| Shopping list | Done. Sunny cannot add to it from a chat yet |
| Research without links, through SearXNG | Done. No real SearXNG tried |
| Mail: preparation, quarantined reader, checks, page | Done on a sample mailbox. No real mailbox sync |

| Check | Result |
| --- | --- |
| Python tests, typecheck, web tests, build, budgets (93.6 KB) | Pass |
| Playwright, installed Chrome | The new `shopping` and `mail` pages pass. The rest not run locally |
| `pnpm lint` | Not run whole: Biome stops on the worktrees under `.claude/`. Changed files pass |

## Compute queue (2026-11-29, fixtures only)

Model and speech calls wait in one queue by class, with starvation protection, budgets checked as
each call starts, and a view in Settings. Python tests cover ordering, starvation, cancellation,
the budget race, night time limits and waking. Not tried against a real Hermes or speech server.

## Sunny's voice (2026-12-18)

| Piece | Status |
| --- | --- |
| Reading replies, answers and debriefs aloud, while they are written | Done |
| One voice for Sunny, mixed from two, with speed and a trial | Done |
| When replies are read, per device | Done |
| Dictation that also works in the desktop app | Done, the desktop app itself not run |
| Units, dates, phone numbers and short forms said as words | Done |
| The same loudness for every voice | Done |
| The speech servers | Kokoro tried on a PC, not installed on the NAS. Not tried: Whisper, an iPhone |

| Check | Result |
| --- | --- |
| Lint (Biome, Ruff), typecheck (tsc, mypy) | Clean |
| Python tests | 764 pass, 63 more than before |
| TypeScript tests | Web 111, UI kit 21, API 2 |
| Playwright, installed Chrome | All 96 pass: `voice` 7 (new), `assistant` 15, `flows` 24, `pages` 23, `notion` 11, `workspace` 13, `desktop` 3 |
| A chat reply in Chrome through Kokoro 0.10.0 on the same PC | First sound 1.1 to 1.2 s after sending; 137 ms added after the first, short sentence and at most 2 ms after the others |
| What reaches the speakers, five voices from the quietest to the loudest | -18.2 to -16.2 dB, peaks below -0.5 dB |
| `voice` and `workspace` again after those two changes | All 20 pass |
| Initial web JS | 101 KB gzipped |

## Sunny workspace (2026-12-10, fixtures only)

Chats became the Sunny workspace on `feat/sunny-workspace`, on top of the UI refresh: canvas,
state line and badge, composer with / and @ menus, folded tool steps, side pane, drawer with
Context, Agents, Memory and History, voice behind its setting, and `GET /api/facts`.

| Check | Result |
| --- | --- |
| Lint (Biome, Ruff), typecheck (tsc, mypy) | Clean |
| Python tests | 503 pass, including the facts endpoint and the microphone policy |
| TypeScript tests | Web 33 (8 new for the workspace's rules), UI kit 21 |
| Playwright, installed Chrome | `pages` 21, `flows` 24 (4 new), `assistant` 12, `budgets` 5 pass. Long runs stall on this PC after a worker dies, at a different test each time; every test passed, some in a second batch |
| Initial web JS | 96 KB gzipped |

Not tried: voice with a real speech server or microphone, a real phone, a screen reader.

## Network diagram (2026-12-13, fixtures only)

The homelab drawn on the Network page from the device list: networks, what each device connects to
and how, hardware, what runs on it, and the device Sunny OS runs on.

| Check | Result |
| --- | --- |
| Lint (Biome, Ruff), typecheck (tsc, mypy) | Clean |
| Python tests | 562 pass, 15 of them new |
| TypeScript tests | 67 pass, 10 of them new (the layout) |
| Playwright, installed Chrome, against a fixture core on port 8796 | `assistant` 14 (1 new) and `pages` 23 pass |
| Initial web JS | 96 KB gzipped |

Port 8788 was taken by another run, so the suites ran against a separate core with
`SUNNY_OS_E2E_URL`. Not tried: the owner's real lab, a phone, a screen reader.

## Devices and logins (2026-12-12, fixtures only)

The owner's devices and their logins on the Network page, joined into the map and sent to Hermes as
the `my-devices` skill.

| Check | Result |
| --- | --- |
| Lint (Biome on `apps`, `packages` and `e2e`; Ruff), typecheck (tsc, mypy) | Clean |
| Python tests | 547 pass, 26 of them new |
| Playwright, installed Chrome | `assistant` 13 (1 new) and the `network` page check pass. The rest not run locally |
| Initial web JS | 96 KB gzipped |

The importer was also run on the owner's real `tailscale status` and SSH config, in memory: 11
devices and 5 logins, joined correctly. Not tried: writing the skill to a live Hermes.

## UI refresh (2026-12-08, fixtures only)

A UI and UX pass over every page, on `feat/ui-refresh`: warm near-black neutrals, named tones,
shared loading, empty and error states, one delete dialog, keyboard shortcuts, linked Settings
sections and a phone menu. No API or core change.

| Check | Result |
| --- | --- |
| Lint (Biome), typecheck (tsc) | Clean |
| TypeScript tests | 48 pass: UI kit 21 (13 token checks), web 25 (5 new for shortcuts), API 2 |
| Playwright, installed Chrome | `pages` 21, `flows` 21, `assistant` 12 and `budgets` 5 pass; screenshots refreshed |
| Initial web JS | 96 KB gzipped |
| Python, Rust, Docker, desktop | Not run: nothing outside the web client changed |

Not tried: a real phone or tablet (only emulated sizes), a screen reader, and the desktop app.

## Sunny's questions (2026-12-18, stand-ins only)

8 new core tests drive both Hermes wires against a local stand-in: one card per question, one answer,
several picks, leaving it to Sunny, running out of time, and nothing asked while the owner sleeps. One
new browser test answers a question in a chat and hands an uncovered question from Ask to Sunny. Not
tried against a real Hermes.

## Notion's blocks, looks and databases (2026-12-18, fixtures only)

| Check | Result |
| --- | --- |
| Core tests | 690 pass, 37 new: databases, files, templates, export, quick add and orders changed outside |
| Web tests | 89 pass, 16 new: block moves, tables, database views |
| Playwright | `notion` 11 new pass: dragging and turning blocks, toggles, tables, pictures, pasting, looks, undo, databases, templates and quick add |
| 5,000 pages on this PC | First read 4.7 s, list 0.4 s, open 5 ms, save 9 ms (135 ms when the first line changes), search 9 ms |

Not tried: a real iPhone's keyboard and touch dragging, and the desktop app.

## Assistants in the workspace (2026-12-18, fixtures only)

| Check | Result |
| --- | --- |
| Core tests | 653 pass, 13 new: who gets in, every tool, refusals, the second port and forged addresses |
| Web tests | 73 pass |
| Playwright | `workspace` 13 pass, with an assistant writing live while the owner types |

Not tried: a real Hermes, Claude Code, claude.ai, or Tailscale Funnel.

## Workspace and calendar (2026-12-18, fixtures only)

| Check | Result |
| --- | --- |
| Lint, typecheck (tsc, mypy) | Clean |
| Unit tests (Vitest, pytest) | 72 web and 640 core, 25 and 60 of them new |
| Playwright, installed Chrome | `workspace` 12 new pass: writing, the menus, links, a second device, no connection, rename, trash, projects, dragging, events, the phone feed and a phone-sized screen |
| Initial web JS | 97 KB gzipped. The editor (194 KB) loads when a page is opened |

Not tried: a real vault with many notes, Obsidian writing to the same folder at the same time, a real
iPhone (writing, or subscribing to the feed) and the desktop app.

## Updates (2026-12-12 and 13, fixtures and stand-ins)

The desktop app asks to update when it starts. The server updates from a script on the NAS that
times the update and goes back when the new version is not healthy.

| Check | Result |
| --- | --- |
| Lint (Biome), typecheck (tsc, mypy) | Clean |
| Unit tests (Vitest, pytest) | 60 and 539 pass |
| Playwright, installed Chrome | `desktop` 3 new pass, with a stand-in desktop shell; `flows` 24 and the `settings` page pass |
| `sunny_update.py` | 10 tests on a stand-in NAS: current, updated and timed, reverted and skipped next time, failed revert, failed deploy, redeploy fallback, refused pull, link safety, install |
| Core reading results | 8 tests: history, notices once and only when fresh, the route |
| `server-update.sh` (Compose) | In a throwaway clone: rebuilds only on a new commit, and retries after a failed build |

Not tried: the real desktop app, anything on the live NAS, the first release upload.

## Hermes 1.0 gateway wire (2026-12-10, stand-in only)

The adapter speaks the gateway wire that Hermes 1.0 uses by default, and the dashboard wire
otherwise; see `docs/hermes-contract.md`, "Gateway wire (Hermes 1.0)". Four new tests drive it: one
against a local websocket gateway (detection, attaching once, approval cards from snapshots and
events, answering one, a stale Stop), one that skips clarifying questions at once, one that waits
for the ready frame before choosing the wire, and one on the exact parameters of create, rename,
send, move, model switch with confirmation, and Stop. Each fails on the adapter before its change.
All Python tests, Ruff and mypy pass. Not tried against a real Hermes 1.0.

## Budgets

| Budget | Target | Measured | How |
| --- | --- | --- | --- |
| Initial web JS, gzipped | under 250 KB | 96 KB (2026-12-08) | `pnpm budgets` |
| Dashboard first paint from cache | under 300 ms | 110 to 180 ms | e2e, API delayed 2 s, median of 5 |
| Input to paint | under 50 ms | 12 to 16 ms | e2e, edit-mode toggle, 9th of 10 |
| Dashboard scrolling | 60 fps | 59 to 61 fps | e2e |
| Observer, desktop (WebGL) | 60 fps | 60 fps | e2e, headless Edge |
| Observer, Pi (Canvas2D) | 30 fps | 30 fps with the CPU throttled 4x; JS heap 5 MB | e2e on this PC, **not a Pi** |
| Blur layers on screen | at most 4 | holds on every page | e2e |
| Desktop cold start | under 1 s | 870 ms median, 820 to 960 | `SUNNY_OS_MEASURE`, app start to first frame, 9 launches, warm OS cache. An earlier set read 915 ms median with a 1070 ms worst |

Latest browser figures are in `docs/budgets.json`. CI uses looser frame-rate and paint limits
because its runners render in software. Cold start is not checked in CI.

## Not verified

- Hermes beyond `hermes-check`, which passed against 0.23.3 on 2026-11-28: no prompt, streaming,
  approval or live event has been tried.
- Anything against a real calendar, weather, Garmin, metrics, Warren or money export. The
  real adapters have parser tests on sample payloads, and the Hermes adapter a local stand-in
  gateway. See `docs/hermes-contract.md`, "To verify against the live server".
- The Pi: kiosk script, memory budget and frame rate on real hardware.
- Desktop lock, unlock, suspend and resume on a real session. The message mapping and idle logic are
  unit tested.
- Desktop tray menu clicks and running the NSIS installer.
- Cold start straight after a reboot, which will be slower than the figure above.
- The CI workflow and the iPhone automations.

## Known gaps in v0

- Nothing produces IDEAS cards outside fixtures (see BLOCKERS).
- Project commit counts include only commits made in agent sessions core observed.
- Night spend is estimated, because `llm.oneshot` reports no usage.
- The compute queue does not order chat prompts or Hermes's own cron and subagent work.
- No hands-free listening, light mode or mobile packaging. Plugin sandboxing is not started.
