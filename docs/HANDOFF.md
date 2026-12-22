# Handoff

Start here on a new device, whether you are a person or a coding agent. Last updated 2026-12-18.

## Where things stand

- Core runs on TrueNAS from `ghcr.io/t3r4bit/sunny-os-core:latest`, in the `sunny-os` app beside
  Hermes 0.23.3, and answers on port 8787 over the tailnet. Each merge to main publishes a new image
  and desktop installer; restarting the TrueNAS app pulls the image.
- Hermes answers through the owner's Codex sign-in since 2026-12-11 (`openai-codex`), a stopgap
  until local models.
- The project was called Parhelion until 2026-11-28 and is now Sunny OS. Sunny is still the
  assistant; Sunny OS is the app.
- A source check against the installed 0.23.3 is in [hermes-compat.md](hermes-compat.md).
- Hermes 1.0 (2026-12-08) changed the chat wire. Core speaks both the old and the new one and picks
  per connection, so upgrading the Hermes image needs no setting. Tested against stand-ins only.
- Next job: try an approval from Sunny OS. The speech servers Sunny's voice needs are described in
  [deploy/speech.md](../deploy/speech.md) and not installed.

## Hermes live test (2026-12-07)

Run from the Windows PC against 0.23.3, calling the adapter directly. Core's routes and the
screens were not exercised.

- `hermes-check` passed all nine checks.
- A prompt streamed and completed, was stored, and gave `session_start` and `session_end`
  events. A tool call gave `tool_start` and `tool_end`.
- Rename, pin and unpin were accepted. The result was not read back.
- **Approvals are untested, because Hermes has them off.** It ran `rm -rf` on a path under
  `/tmp` that does not exist and asked for nothing. Its `default` profile has
  `approvals.mode: off` and `approvals.timeout: 0` (read from `/api/config`). Turning them on
  needs both changed: by the v0.23.4 source, `off` approves everything and a timeout of 0 expires
  a prompt at once. `smart` and 300 are that source's defaults. They are on since: on 2026-12-12
  the live settings read `smart`, 300 and `cron_mode: deny`. An approval is still untried.
- `llm.oneshot` returned clean JSON with the default 800 tokens. With 20 tokens it returned the
  model's reasoning instead of an answer. Night jobs ask for 400, which was not tried.
- The test left a chat named "Sunny OS live test (done)" in Hermes.

## Categories and recipes (2026-12-22)

Built on `feat/workspace-categories`. Run on fixtures only, in a browser at desktop and phone width.

- Categories are sections of the Workspace sidebar. Core keeps them in the top folder's contents
  file as `categories: {"Food": ["Recipes"], ...}` (`PageStore.set_categories`, `categorize`), so a
  folder without a page, or one Sunny OS writes, can be put in one too. `PageRow.category` and
  `PageList.categories` carry them; `PUT /api/pages/categories` replaces them whole.
- Web: `notes/categories.ts` (rules, tested), sections in `notes/Tree.tsx`, `CategoryName` and
  `CategoryPick` in `notes/dialogs.tsx`. A page goes in by dragging it onto a heading, by the
  heading's +, by New page, or by its page's More menu.
- Recipes: New page, Recipes, makes a database from `database.RECIPES`. Its columns have the names
  the Notion import gives the owner's own Notion recipe database (Cuisine, Meal, Tags, Prep min,
  Cook min, Servings, Rating, Last made, Source URL), plus a Total min formula. A database's
  `template` is what a new row's page starts with.
- Any database with selects or multi-selects gets a search and chips above its rows
  (`narrowed` in `notes/database.ts`). Nothing in it is saved.
- A page with an Ingredients heading, or an Ingredients property from Notion, offers
  "Add ingredients to Shopping" in More (`notes/recipes.ts`).
- Next: the owner's real Notion import, then put its pages into categories. Assistants do not see
  categories yet: the MCP tools list pages without them.

## One Workspace tab, and import from Notion (2026-12-18)

Built on `feat/one-workspace`. Run on fixtures only; no real Notion export has been read yet.

- Web: `notes/views.ts` lists what the tab holds. `pages/Workspace.tsx` frames Calendar, To-dos,
  Shopping and Projects, which keep their addresses and shortcuts. `notes/ImportDialog.tsx`.
- Core: `pages/notion.py` reads the export, `PageStore.add_many` writes it, and
  `POST /api/pages/import` takes the zip as the request's body. Each page keeps its Notion number in
  the property `notion`, which is how a second import knows it.
- The shapes it expects are in `tests/test_notion_import.py`. They are from knowledge of the format,
  not from a file of the owner's, so the first real export is the test that counts.
- 3,060 pages took 5 s on a PC.

## The rest of Notion's blocks and databases (2026-12-18)

Built on `feat/notion-rest`, on top of `feat/one-workspace`. Run on fixtures only.

- Blocks: `notes/more.ts` draws them, with their rules in `notes/blocks.ts` and the sites that may be
  shown in `notes/sites.ts`. Columns and synced sections are small editors inside the page's editor;
  `parts` in `Editor.tsx` is what all of them are made of.
- Databases: `notes/formula.ts` reads and works out formulas without running code, `notes/computed.ts`
  fills in formulas and rollups before filters and totals see the rows, `notes/timeline.ts` and
  `TimelineView.tsx`. Core only keeps the definitions and sends the pages rollups name (`related`).
- A new site for embeds goes in `notes/sites.ts`, `FRAMES` in `security.py` and the desktop app's
  `tauri.conf.json`. A test compares the three.
- Assistants see a formula's definition but not its answer, since clients work it out.

## Sunny's questions (2026-12-18)

Built on `feat/ask-back`, on top of `feat/notion-blocks`. `hermes/real.py` turns `clarify` prompts of
both wires into cards (`Question` in `workspace/Thread.tsx`); `may_ask` is off while the owner sleeps.
Next: ask a live Hermes something unclear, and install the skill once the owner agrees.

## Notion's blocks, looks and databases (2026-12-18)

Built on `feat/notion-blocks`, on top of `feat/assistants`. Run on fixtures only.

- Web: `notes/blocks.ts` (blocks as lines of markdown, tested), `Handles.tsx`, `rich.ts` (tables,
  pictures, callouts, toggles), `paste.ts`, `PageHead.tsx`, `database.ts` (rules, tested) and
  `DatabaseView.tsx`. `usePage.ts` opens a page and keeps it in step.
- Core: `pages/database.py`, files and export in `pages/store.py`, `reminders/phrase.py`.
- Next: what is listed as left in [PLAN.md](PLAN.md), and a look at it on a real phone.

## Assistants (2026-12-18)

Built on `feat/assistants`, on top of `feat/workspace-pages`. Run on fixtures only.

- `assistants.py` is the MCP server and the door in front of it. `create_public_app` in `app.py` is
  the second port, off until `SUNNY_OS_MCP_PORT` is set.
- `apps/web/src/notes/writing.ts` shows an assistant's edit as it is written.
- Next, by the owner: the keys and settings in [deploy/assistants.md](../deploy/assistants.md).

## Workspace and calendar (2026-12-18)

Built on `feat/workspace-pages`. Run on fixtures only.

- Core: `pages/` (`text.py` properties, links and merging; `paths.py` what a page may be called;
  `store.py` files, index, versions, moving, trash; `calendar.py` events as pages) and
  `routes/pages.py`. In fixture mode pages live in the data folder, never in the vault.
- Web: `apps/web/src/notes/`. `session.ts` keeps one open page in step with core, `drafts.ts` keeps
  unsent text on the device, `live.ts` is how markdown looks while it is edited.
- The first start against a real vault writes a `__d.md` contents file into each of its folders.
- The requests this comes from, and what is next: [PLAN.md](PLAN.md), "Requests, 2026-12-18".

## Updates and the public repository (2026-12-12 and 13)

Built on `feat/startup-update`.

- The repository is public. **The core image is not yet** (an anonymous pull answered 403 on
  2026-12-18): the owner sets that on GitHub under Packages, `sunny-os-core`, Package settings. Each merge to main also puts the installer on
  the Releases page (`release.yml`, job `github-release`).
- Server: `deploy/sunny_update.py`, installed on the NAS with the one line in the README's
  "Updates", runs as the TrueNAS cron job "Sunny OS update". It pins core to an image digest,
  times the update and goes back after five minutes without three healthy answers. Results:
  `last.json` and `history.jsonl` beside it; core reads them (`server_updates.py`,
  `GET /api/updates`, Settings > About) and Sunny reads `/opt/data/sunny-os-update.json`.
- Sunny: the skill in `deploy/hermes/sunny-os-update` says how to start the job and read the
  result. Not installed in Hermes yet.
- `deploy/server-update.sh` is now for a Docker Compose checkout only.
- Desktop: `apps/web/src/shell/StartupUpdate.tsx` asks once per start. `Dialog` now focuses a child
  marked `data-autofocus` once it is open. React's `autoFocus` fires while the dialog is still
  closed, so Confirm's Cancel had not been focused first as intended.
- Not verified: anything on the live NAS (`app.config`, `app.update`, `cronjob.run`, the NAS's
  Python), and the first `github-release` run. The API calls were checked against the TrueNAS
  25.04 and 25.10 reference only.

## Foundation phase (2026-11-29)

Built on `feat/foundation-notify-alarms` (pull request 2) and in `main` since 2026-11-29.

- Capability registry, shown in Settings (`capabilities.py`).
- Notification channels with routing, history, limits and test buttons (`notify/`).
- Alarms and reminders at `/alarms` (`reminders/`).

Home Assistant was added for every tier on 2026-11-29 and is the only channel since 2026-11-30. The
owner confirmed that their own alarms fire during sleep and reminders wait, and received a test on
their phone.

## Assistant, foundation and Garmin check (2026-11-29)

Built on `feat/assistant-and-foundation`. Run on fixtures and tests only.

- Ask page (`/ask`, also from `Ctrl K`): says what is not connected and answers from Sunny OS's own
  docs (`assistant/ask.py`, `assistant/docs.py`). Keep [GUIDE.md](GUIDE.md) true: answers quote it.
- Project Wizard on the Projects page: three questions make `<area>/<project>` with a README and
  AGENTS.md (`assistant/wizard.py`). Off until `SUNNY_OS_PROJECTS_DIR` is set.
- Network map in Settings, drawn from settings and the last checks (`network.py`).
- Local speech to text and text to speech behind `adapters/voice.py`, with `/api/voice` routes. No
  microphone capture and no voice screen. Never tried against a real speech server.
- Garmin daily check on the Health page.
- Mail is designed, not built: [mail-design.md](mail-design.md).

Next: answer the mail design's decisions, and provide the speech and projects settings in
[BLOCKERS.md](BLOCKERS.md).

## Shopping, research search and mail (2026-12-08)

- New pages **Shopping** and **Mail**. Mail shows a sample mailbox only.
- Research topics can be queued without links once [deploy/search.md](../deploy/search.md) is set up.
- Next for mail: the owner picks an account and which model may read it.

## Compute queue (2026-11-29)

Built on `feat/compute-queue`, on top of the branch above. Run on fixtures and tests only.

- Every model call (`spend.py`) and speech call goes through `compute.py`: now, soon, later. A new
  caller states its class. Shown in Settings without any prompt text.
- Night time limits stand still while a job waits, and waking stops an unforced job at once.
- It cannot order chat prompts (`hermes.submit`) or Hermes's own cron and subagent work.

See "Compute queue" in [DECISIONS.md](DECISIONS.md).

## Sunny's voice (2026-12-18)

Built on `feat/voice`. Run on fixtures, and in a browser with the real Kokoro-FastAPI 0.10.0 in Docker
on a PC. Never against Speaches, so dictation is untried, and never on the NAS.

- `speaking.py` has Sunny's voice, what is said of markdown, and the speech kept in memory.
  `adapters/voice.py` talks to the servers. Routes are in `routes/foundation.py`.
- In the web app, `lib/speech.ts` plays, `workspace/sentences.ts` cuts a reply while it is written,
  `workspace/aloud.ts` follows a chat, and `pages/VoiceSettings.tsx` is the choice of voice.
- Fixtures speak silence of about the right length, so the buttons and timing can be tested.
- `lib/level.ts` plays every voice at the same loudness. Kokoro leaves about 0.1 s of silence before
  and 0.4 s after each piece, which is the pause between sentences.
- To hear what Kokoro makes of a text without listening, ask its `/dev/captioned_speech`: it answers
  with the words it said.
- Next: install the servers and time the first sentence on the NAS.

## Sunny workspace (2026-12-10)

Built on `feat/sunny-workspace`, on top of `feat/ui-refresh` (pull request 30). Run on fixtures.

- `/chats` is the workspace: `apps/web/src/pages/Chats.tsx`, with its parts in
  `apps/web/src/workspace/`. Rules that need no browser (steps, artifacts, state, / commands) are
  in `workspace/model.ts` with tests.
- Core gained `GET /api/facts` for the Memory tab, and allows the microphone for its own pages.
- Next: try voice with a speech server set up, and the workspace on a phone.

## Network diagram (2026-12-13)

Built on `feat/network-diagram`, which starts from `feat/device-map` (pull request 33). Run on
fixtures and tests only.

- `schemas.py` gained networks, a device's uplink, hardware and items, and `core`. `machines.py`
  checks them and keeps the networks; `network.py` puts core's folders on the device marked `core`.
- `apps/web/src/pages/diagram.ts` lays the diagram out (tests in `diagram.test.ts`);
  `NetworkDiagram.tsx` draws it; `Devices.tsx` edits the new fields and the networks.
- Next: type in the real lab once deployed. Then stage 2: a read-only TrueNAS key (pools, disks,
  apps; HTTPS only, since TrueNAS revokes a key sent over HTTP) and a Tailscale `devices:core:read`
  credential, and the change log. See "Network map" in [DECISIONS.md](DECISIONS.md).

## Devices and logins (2026-12-12)

Built on `feat/device-map`. Run on fixtures and tests; nothing was written to the live Hermes.

- `machines.py` holds the list, the import and the text Sunny gets; `routes/machines.py` serves it;
  `apps/web/src/pages/Devices.tsx` is the panel on the Network page.
- `save_skill` is the only Hermes call that writes a skill. See "Network map" in
  [DECISIONS.md](DECISIONS.md).
- Next, once deployed: import the real devices, mark the logins Sunny may use, and ask Sunny in a
  chat to correct its memory, which has an old NAS address and Pi user name.

## UI refresh (2026-12-08)

Built on `feat/ui-refresh`. Web client only, run on fixtures and the browser tests.

- Tokens in `packages/ui/tokens.ts`: warm near-black neutrals (no blue), tones named `brand`,
  `warning`, `danger`, type and control scales. See "No blue in the neutrals" and the entries after
  it in [DECISIONS.md](DECISIONS.md).
- Shared kit in `packages/ui/src/primitives.tsx`: button tones with `busy`, `Status`, `ErrorState`,
  `Empty` with an action, `Confirm`, `Keys`. Use these rather than new one-off markup.
- Keyboard shortcuts in `apps/web/src/lib/hotkeys.ts`, listed in [GUIDE.md](GUIDE.md). A page adds
  its own keys with `useHotkeys`.
- Settings sections have addresses such as `/settings#devices`.

Next: try it on a real phone and with a screen reader.

## Set up a new device

Install Git, Node 26, pnpm 12 and [uv](https://docs.astral.sh/uv/). uv fetches Python 3.12.

```sh
git clone https://github.com/T3R4Bit/Sunny_OS.git
cd Sunny_OS
pnpm install
uv sync
pnpm build
```

Run it on sample data, then open <http://localhost:8787>:

```powershell
$env:SUNNY_OS_FIXTURES='1'; uv run core
```

```sh
SUNNY_OS_FIXTURES=1 uv run core
```

Extra tools, only if you need them:

| For | Install |
| --- | --- |
| Desktop app (Windows) | Rust (rustup) and the Visual Studio 2022 C++ Build Tools |
| Containers | Docker |
| `pnpm e2e` | Chrome or Edge on Windows; elsewhere `pnpm exec playwright install chromium` and set `CI=1` |

## What does not travel through Git

| Item | On a new device |
| --- | --- |
| `.env` and `deploy/.env` | Create from the `.env.example` files. Keep values in a password manager |
| `data/` (database, password, keys, layout, history) | Starts empty. Run `uv run core set-password`, then make keys again |
| The desktop app's stored sign-in | Sign in again |
| `node_modules`, `.venv`, build output and the installer | Rebuild |
| `.claude/` and agent chat history | Not copied. This file and the other docs carry the context |

## Connect Hermes

Done on the Windows PC on 2026-11-28. Follow these steps on another device or host, reusing the
token Hermes already has (skip steps 3 and 4).

1. In TrueNAS, check that the Hermes app is running, and note its version. The adapter was written
   for `v0.23.4`.
2. Check that this answers with JSON:
   `http://nas.example.ts.net:9119/api/status`
3. Make a token of 32 characters or more:
   `uv run python -c "import secrets; print(secrets.token_urlsafe(32))"`
4. In TrueNAS, edit the Hermes app, add the environment variable
   `HERMES_DASHBOARD_SESSION_TOKEN` and save. Restart the app if saving does not.
5. Copy `.env.example` to `.env`. Set `SUNNY_OS_FIXTURES=0`, `HERMES_URL`, the same token and
   `SUNNY_OS_HERMES_PROFILES=default`.
6. Run `uv run core hermes-check`. It calls only read endpoints and no model. Its output can include
   chat titles and project names.

Last result, 2026-11-28: `hermes-check` passed all nine of its checks against version 0.23.3 on
port 9119, with the `basic` and `session-token` sign-in providers and one profile (`default`). No
prompt, streamed reply, approval or live event has been tried. The earlier failures were on port
30433, the spec's port.

## After Hermes

The wider plan (Hermes pack, notifications, voice, mail, security) is in [PLAN.md](PLAN.md).

Everything else needed for real data is in [BLOCKERS.md](BLOCKERS.md). Set up weather early,
because missed days of air pressure cannot be backfilled.

## Log

| Date | What happened |
| --- | --- |
| 2026-11-27 | Initialized the repo from [SPEC.md](SPEC.md) and built v0 (milestones M0 to M10, in grouped commits) |
| 2026-11-27 | Verified on fixtures: tests, lint, typecheck, browser tests, Docker, desktop smoke, budgets. See [PROGRESS.md](PROGRESS.md) |
| 2026-11-27 | Hermes connection attempted and postponed |
| 2026-11-28 | Renamed to Sunny OS, re-verified, published to GitHub |
| 2026-11-28 | Recorded the post-v0 plan in [PLAN.md](PLAN.md). Hermes port 30433 still did not accept a connection from the PC |
| 2026-11-28 | Found Hermes on port 9119 and updated the compose file, `.env.example` and docs |
| 2026-11-28 | Set the Hermes session token and passed `hermes-check` against 0.23.3 |
| 2026-11-29 | Compared the adapter with Hermes 0.23.3 source and fixed the profile and prompt problems |
| 2026-12-08 | UI refresh: neutral tokens, shared states, shortcuts, Settings sections, phone menu |
| 2026-12-10 | Sunny workspace: Chats rebuilt around the conversation, with a drawer and a side pane |
| 2026-12-12 | Devices and logins on the Network page, sent to Hermes as the `my-devices` skill |
| 2026-12-13 | Network diagram drawn from the device list |

| 2026-12-07 | Live test against Hermes: prompt and events worked, no approval was asked for |

Why things are built as they are: [DECISIONS.md](DECISIONS.md). Hermes API details:
[hermes-contract.md](hermes-contract.md). Rules for working in the repo: [AGENTS.md](../AGENTS.md).

## Notes for coding agents

- Read [AGENTS.md](../AGENTS.md) first and keep this file current when you finish a piece of work.
- The first build was done on Windows 11 with the repo in `Documents\Parhelion`.
- Not yet tried anywhere: a Raspberry Pi, the iPhone automations, a real lock or suspend cycle, tray
  clicks and running the installer.
