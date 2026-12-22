# Decisions

One entry per non-obvious choice. Newest sections follow the build order.

## Repo and tooling

**Renamed from Parhelion to Sunny OS** on 2026-11-28, at the owner's request. This covers package
and module names, the `SUNNY_OS_` variable prefix, the `sos_` token prefix, the desktop identifier
and database file names. There is no migration, because nothing real had been deployed. The spec's
text was renamed too; the text as received is in the first commit.

**Paths in the spec.** The pasted spec lost its slashes (`docsSPEC.md`, `appsweb`, `apiws`). Read as
`docs/SPEC.md`, `apps/web`, `/api/ws`. `docs/SPEC.md` keeps the text exactly as received.
Alternative: ask first; not worth blocking, the intent was unambiguous.

**Hermes pin `v0.23.4`.** The newest stable tag. The repo also carries `v2026.x` date tags whose
newest (`v2026.9.24`) is version 0.21.5, and many `rc`/`canary` tags, which were ignored. Moved to
`v1.0.0` on 2026-12-10 for the gateway wire; the dashboard wire's rows keep their `v0.23.4` lines.

**Node 26, Python 3.12, TypeScript 5.9.** Node 26 is the current LTS. TypeScript 7 was available but
`openapi-typescript` uses the 5.x compiler API.

**Few front-end dependencies.** The router, store, widget grid, charts and command palette are small
local code, which keeps the first load at about 92 KB gzipped. Alternatives: react-router,
zustand, react-grid-layout, a chart library.

## Core

**The weekly check asks no model** (2026-11-30). It reads core's own records and the vault, so it costs
nothing and runs when Hermes is down. Logged warnings and errors are counted in the database after
secrets are scrubbed, and kept for 30 days. A missed Sunday is made up at the next start. Notes that
came from Hermes are not checked for broken links.

**Two metrics targets need nothing installed** (2026-11-30). `local` reads the computer core runs on
(with `psutil`), and `hermes` asks Hermes for the machine it runs on. Other machines still need an
exporter. The network map has its own page, with a drawing, and left Settings.

**Models are picked the way Hermes picks them** (2026-11-30). The list is Hermes's own. A pick in a
chat uses `config.set` with `--session`; the default for new chats uses `/api/model/set`, which
writes Hermes's configuration and so needs the `admin` scope. Provider keys are not handled here:
they are set up in Hermes.

**Hermes's notes are copied into the vault** (2026-11-30). Each profile's SOUL, MEMORY, USER and
skills are written to `Hermes/` inside the vault about once an hour, using read-only requests, so
they can be read in Obsidian. The copy is one way. Configured secret values are removed from the
text.

**Past air pressure comes from Open-Meteo** (2026-11-30). OpenWeatherMap sells history, so days
with no reading are filled once a day from Open-Meteo, which needs no key. It is sent the location
rounded to one decimal place and nothing else. The midday value is stored; today's reading still
comes from OpenWeatherMap.

**Updates come from GitHub through core** (2026-12-08, owner's request). Each merge to main builds
the desktop installer, signs it with an Ed25519 key held as the `SUNNY_OS_UPDATE_KEY` secret, and
puts it in the core image pushed to `ghcr.io/t3r4bit/sunny-os-core`. The desktop app fetches it
from core and checks the signature before running it. Alternative: Tauri's updater plugin, which
would need a public download host or new crates.

**The repository and its downloads are public** (2026-12-12, owner's request), so the server and a
new desktop install fetch updates without a registry or GitHub sign-in. Each merge to main also
attaches the installer to a GitHub release. Secrets stay out of the repository as before; the whole
history was searched for keys and tokens before the change and held only test values.

**The desktop app asks at start** (2026-12-12, owner's request). It offers a newer version once
each time it starts, and "Not now" keeps the one it has. It still takes the installer from core
rather than GitHub, so it never runs ahead of the server it talks to. Alternative: the app
checking GitHub directly, which could install a client newer than core.

**The server updates itself from a script on the NAS, with a timed revert** (2026-12-13, owner's
request: Sunny starts its own updates, they are timed, and a version that does not come up is
undone). Core and Hermes share one TrueNAS app and restart together, so neither can watch an
update through to the end; `deploy/sunny_update.py` runs on the NAS as a TrueNAS cron job instead.
Sunny starts that job with `cronjob.run` through the login it already has, so it gains no new
rights on the NAS, and the owner's schedule runs the same job. Each update pins core to an image
digest in the app's compose file, because TrueNAS may pull again on a redeploy and a retagged
image would not survive that. A version counts as up after three healthy answers in a row from
inside its container; past five minutes the script saves the logs, goes back to the previous
digest and records the failed one so it is never tried again. Results are files the script writes:
core reads them through a read-only mount and sends the notice, and Sunny reads a copy in Hermes's
data folder, written so a link placed there is replaced, not followed. "Fixing" stops at going
back and keeping the failed version's logs for a person or Sunny to diagnose; nothing changes the
code by itself. Alternatives: Hermes and core as separate apps, so Hermes could run the update (a
second app to manage), or a sidecar with the Docker socket (root on the NAS from inside the app).

**Hermes job outcomes are relayed by core** (2026-12-08, owner's request: all notifications through
Home Assistant). Core reads the job list every five minutes and sends the name and outcome, not the
report. Alternative: a Home Assistant channel inside Hermes, which its dashboard does not list.

**One-time codes are optional and set at a terminal** (2026-12-08, owner's request). `core set-2fa`
turns on RFC 6238 codes. A device is asked at its first sign-in and then remembered until the
password or the codes are set again. Ending a sign-in in Settings does not forget the device,
which would still need the password. A lost authenticator is recovered with `core set-2fa --off`.

**Warren, ntfy and Discord are removed** (2026-11-30), at the owner's request. Home Assistant is the
one notification channel. Saved routes that name a removed channel ignore it, and old settings in
`.env` are ignored. The spec still describes them.

**An `admin` scope.** The spec lists five data scopes plus `kiosk`. Device management and settings
need a gate of their own, otherwise any leaked `chat` token could mint tokens. Alternative: reuse
`approve`.

**Scope names** are written `finance:read` and `signals:write` (the paste shows `financeread`,
`signalswrite`).

**Kiosk is a restriction, not only a scope.** A device with `kiosk` is refused by every route unless
that route opts in, and cannot be granted anything beyond `read`. New routes are closed to the Pi
by default.

**The sleep toggle for the Pi** also covers cancelling or accepting a pending change, because the
confirm window is shown there.

**Source addresses.** Checked in a pure ASGI layer so it also covers the WebSocket.
`X-Forwarded-For` is read only from listed proxies; uvicorn's own proxy handling is off.

**Desktop connects from Rust, with no CORS.** The spec gives the Rust side the keychain and the
connection, so the webview passes requests through it and never holds the token. Alternative: the
webview calls core directly with a bearer token, which needs CORS and exposes the token to scripts.

**One SQLite connection behind a lock.** One user, small queries. Alternative: aiosqlite or an ORM.

## Hermes

**Hermes port 9119, not 30433.** The spec gives 30433; the running app refused it and answered on
9119 on 2026-11-28. The spec stays as written. Alternative: move the TrueNAS app to 30433.

**Prompts without a card are declined as not shown (`4404`).** Another attached client can still
answer them. Alternative: send no reply, which leaves the prompt waiting until it times out when
Sunny OS is the only client.

**A configured profile that Hermes lacks is skipped.** One missing profile no longer stops session
watching or fails the pages that combine profiles. Alternative: read the profile list from Hermes;
the shape of `/api/profiles` is unverified.

**Approvals are answered on the server-request frame.** Hermes sends `approval` as a JSON-RPC
request; core replies on the same id. `approval.respond` exists and is documented, but replying to
the request is the protocol's primary path. Unverified live.

**Core watches other clients' sessions** by polling `session.active_list` and calling
`session.activate`, which adds a viewer. Without this the Observer sees only sessions core started.
Side effect to confirm live: an attached viewer keeps a session from being reaped.

**Core speaks both Hermes wires** (2026-12-10). Hermes 1.0 (released 2026-12-08) relays the
dashboard's `/api/ws` to the gateway by default, and the gateway refuses most chat calls core made
before: new chats, sending to a chat that was not open, Stop, moving a chat, renaming an empty chat
and switching a chat's model. Approval cards would also vanish within 5 seconds. Core now reads
`session_authority` from `gateway.ready` and uses the gateway's shapes on that connection, and the
old ones elsewhere, so the installed 0.23.3 keeps working and an upgrade needs no setting.
Alternative: set `dashboard.sessions: legacy` on Hermes, which keeps the old wire but is deprecated
and keeps gateway-run turns out of sight.

**On a gateway, a new chat is made untitled, then renamed** (2026-12-10). A titled create there
reopens any chat already holding the title. A failed rename is logged and the chat is kept; Hermes
titles it after the first reply. Split chats send no parent link, which the gateway does not take;
core's own `chat_splits` table already links them.

**On a gateway, Stop and edits read the session first** (2026-12-10). Stop names the running turn
and edits name the revision, so core resumes the chat (it is already attached, so this is a
snapshot read) and uses its `execution_generation` and `revision`. A refusal for a stale value
carries the fresh one and is retried once. A stale Stop means the turn already ended and counts as
done. A model the gateway guards is sent again with its token only when the owner already said yes.

**On a gateway, clarifying questions are skipped at once** (2026-12-10). Core shows no clarify
card. On the dashboard wire it declines the `clarify` server request. On a gateway it answers each
`clarify.request`, and each open question a resume lists, with an empty answer, which Hermes reads
as a skip. Unanswered, each question held the turn for Hermes's clarify timeout (90 s by default in
1.0) with nothing on screen. This also skips a question that another client watching the same chat
could have answered. Alternative: show the question in Sunny.

**All model calls use `llm.oneshot`.** It has no tools, so night jobs structurally cannot create
tools, send messages or push. Alternative: agent sessions with a restricted toolset.

**Spend is estimated** from text length (`SUNNY_OS_USD_PER_MTOKEN`) because `llm.oneshot` returns
no usage. The night bucket is separate from the day bucket.

## Sleep

**Weights.** Focus +0.60, desktops away +0.35, 30 quiet minutes +0.15, usual window +0.20 or -0.50
outside it, recent activity -0.50, desktop in use -0.25, Pi touched -0.10. Enter at 0.70, withdraw
below 0.45, 15 minutes minimum dwell. The out-of-window penalty is large enough that focus, a
locked PC and quiet together cannot sleep a 15:00 nap.

**Auto-wake only between 04:00 and 18:00.** The spec says after 04:00; an upper bound stops an
evening Focus change from waking a manual early night.

**A focus-off within 12 minutes of a snooze is ignored,** since iOS can drop the Sleep focus while
the alarm is still snoozing.

**"I'm awake" before 04:00 goes straight to AWAKE,** not WAKING: it is a break in the night.

**Can't sleep is proposed, never applied automatically.** The spec says "proposes".

**The time prior** is the median bed and wake time of the last 30 recorded nights, once there are at
least five; before that 23:00 to 07:30. The window opens an hour before bedtime.

## Debrief

**Day key.** Debriefs file under the logging day. A morning debrief asked for before 05:00 shows the
calendar date's events, because that is the day in front.

**Suggestions** are one work block for the nearest dated task in the first free gap of two hours or
more. Approving it creates a block inside Sunny OS only; no outside calendar is written.

**Ideas have no producer in v0.** The card type, approval and revert work, but none of the night jobs
in section 5 is defined as generating ideas. Only fixtures create them.

**Money is removed per request** from a debrief for devices without `finance:read`. The vault export
keeps it; the vault stays on the homelab.

## Data sources

**Calendar by secret iCal URL.** Read-only and no OAuth. Alternative: CalDAV or provider APIs.

**Tasks live in Sunny OS's database.** Alternative: an external task service (see BLOCKERS).

**System metrics from Prometheus exporters** (`node_exporter`, `nvidia_gpu_exporter`): stable,
documented formats on any host. Alternative: the TrueNAS API, whose shape differs by release.

**Warren** is read from one JSON document in Sunny OS's own shape, because Warren's API is unknown.

**Sunny Readiness formula** is new: the original lives in the private rebuild guide. Weights are
sleep duration .30, quality .25, body battery .15, stress .10, resting HR .10, training load .10.

**Garmin day keys.** Garmin files the night ending on day D under D; Sunny OS files it under D-1,
the logging day it began.

**Project activity counts come from events core has seen,** so commits made outside agent sessions
are not counted.

## UI

**Alarm times show in core's timezone** (`SUNNY_OS_TIMEZONE`) on every device, at the owner's
request on 2026-11-29, because that is the zone a typed time is read in. Other times in the app
still follow the device.

**12-hour time** ("9:30 PM") everywhere the app writes a time, at the owner's request on 2026-11-29.
The spec's examples are 24-hour and stay as written. API values stay 24-hour; native time inputs
follow the device's locale.

**Grid units are columns.** `S` 1x1, `M` 2x1, `L` 2x2 on 12, 6 or 2 columns by device width. Six `L`
and six `M` widgets make the default exactly one 12 by 3 screen.

**Panels are translucent without blur.** Twelve blurred widgets would break the four-layer limit, so
only the sidebar, banner, dialog and kiosk bar blurred. Since 2026-12-08 none of them do: the
sidebar, menus, dialogs and toasts are solid tonal steps of the neutral scale, which reads more
clearly and costs nothing. The `.glass` class and the four-layer test remain.

**No blue in the neutrals** (2026-12-08). At the owner's request the grounds, sidebar and grey text
are warm near-black (`#0c0b0a` to `#23211f`) instead of navy. Paper text, orange, gold and red are
unchanged, and every text colour still meets WCAG AA on every surface (`tokens.test.ts`, which also
fails if a neutral's blue channel exceeds its red). `docs/SPEC.md` §6 still says navy and is left as
received, per AGENTS.md. The brand kit's icons and the favicon keep their navy tile.

**Tokens name jobs, not colours** (2026-12-08). `sunny`, `action` and `alert` became `brand`,
`warning` and `danger`, because `tone="action"` meant orange on a button and gold on a tag. Buttons
are `primary`, `secondary`, `ghost` or `danger`; one primary per view. Tokens also carry the type
scale with line heights on the 4 px grid, control heights (28, 32, 44 px), a 48 px page header and
one shadow for layers that float. Spacing is 4 to 48 px in steps of the 4 px grid; the grid gap went
from 10 to 12 px.

**Health reads quiet** (2026-12-08). Connected, online, sent and fine show a small orange square
and plain words (`Status`), not an outlined tag; problems show red, waiting gold, off a hollow
square. Orange stays the colour of live state, as the spec says, so there is no green. Load meters
are grey until 75 percent (gold) and 90 percent (red). Tags are kept for kinds and counts.

**Type: mono for data only** (2026-12-08). Panel titles are 14 px semibold sans instead of 11 px
uppercase mono, page titles 22 px. Mono stays for numbers, times, paths, commands and logs, as the
spec says; debrief lines, captions and hints moved to sans. The uppercase overline is kept for stat
labels and groups inside a panel.

**Errors are not empty states** (2026-12-08). A failed load shows `ErrorState`: what failed, the
reason and Try again. Failed actions show a red toast that stays 10 seconds and is announced at
once; information toasts stay neutral for 6. Empty states still state facts and may add a next step
(a link to the Settings section that connects the source).

**One way to delete** (2026-12-08). To-dos, alarms, keys, other devices' sign-ins and subagents all
ask in the same `Confirm` dialog, which names the action and focuses Cancel. The two-click
"Confirm delete" button and the immediate Revoke are gone. Signing yourself out from the page header
does not ask.

**Keyboard shortcuts** (2026-12-08). One listener in `lib/hotkeys.ts`; pages add keys while shown.
`?` lists them, `/` focuses the page's search or opens the palette, G then a letter opens a page, N
makes something new on Chats, To-dos, Alarms and Projects, E edits the dashboard, and `[` `]` step
through debrief days. Nothing fires while typing in a field, with Ctrl, Alt or Command held, or
while a dialog is open. Hints show on hover in the sidebar and beside pages in the palette, never on
touch screens.

**Settings is one page with sections** (2026-12-08). Connections, notifications, sleep, night jobs,
models and compute, devices and the installation each have a heading and an address
(`/settings#sleep`), with a side menu on wide screens. The palette and the queue widget link to
their section. The sections are not landmark regions, so the panels' own regions keep unique names.

**A menu on phones** (2026-12-08). Under 760 px a top bar holds Menu, the wordmark, the connection
square (with words when not connected) and Search; the sidebar slides in over a scrim. Chats and
Projects detail views gain a link back to their list.

**Chats became the Sunny workspace** (2026-12-10). At the owner's request, from a brief for a calm,
command-first assistant workspace. The conversation takes the canvas (a 720 px column); a drawer
holds Context, Agents, Memory and History (the chat list moved there); a side pane opens only when
a reply makes something worth reading on its own: a code block of 8 lines or more, a table of 4
rows or more, a tool's output or a subagent's. Tool calls in a row fold into one line ("Ran 3 tools
· 4.2 s") that opens to the steps. Nothing new is asked of Hermes: the workspace uses the chat
stream's start, delta, tool, complete and error frames as before.

**One state, said once** (2026-12-10). A 2 px line along the top of the canvas and a short badge
say what Sunny is doing: Listening, Thinking, Writing, Running a tool, waiting for you, a failed
turn, background work, or Idle, in that order of importance. Only live work moves the line;
waiting is gold, failure red. It reads the chat's own stream and the socket's widgets; nothing
polls. The drawer's Agents tab reads subagents when it opens, again whenever the socket reports a
change in agent sessions, and on Refresh; it runs no timer.

**Panels take longer than the spec's motion** (2026-12-10). The spec keeps motion to 120-200 ms.
The brief asked for 280-400 ms on panels and about 100 ms on streamed text, with a weighted
deceleration (`cubic-bezier(0.16, 1, 0.3, 1)`) and 36 ms between children; the owner chose the
brief for panels and streaming only. Hover and press stay at 120-160 ms. Everything moves by
transform and opacity; with reduced motion, distances go to zero so arrivals are fades, and loops
run once. `docs/SPEC.md` is unchanged.

**/ commands run app actions** (2026-12-10). `/new`, `/ask`, `/split`, `/model`, `/rename`, `/move`
and `/stop` do what their buttons do; none is sent to Sunny as text. The ⌘K palette and the `/` and
`@` menus share one list component.

**Saved facts are readable** (2026-12-10). `GET /api/facts` lists filed facts, newest first, for the
Memory tab. Read only, chat scope; proposals and dismissed facts are left out. Fixtures now seed
three filed facts.

**Voice needs the microphone, for Sunny OS only** (2026-12-10). The Permissions-Policy header now
allows `microphone=(self)` (camera and location stay off). The composer offers Voice only when
speech to text reads as connected; the browser records, `/api/voice/transcribe` writes it out, and
the text lands in the composer to read before sending. Not tried against a real speech server.

**One renderer contract.** Both Observer renderers draw the same shape list from one model.

**Local Playwright uses installed Chrome,** or Edge where Chrome is missing; CI uses Playwright's
Chromium. `SUNNY_OS_E2E_CHANNEL` overrides it. The run has a 10 minute global timeout (see the
hang in [PROGRESS.md](PROGRESS.md)).

## Notifications and sleep

**An alarm you set yourself goes out while SLEEPING.** Confirmed by the owner on 2026-11-29. The
spec says alerts queue while sleeping; an alarm that waits until you wake is no
alarm. Alarms also skip the rate limit. Reminders, approvals and errors are held until you wake.
Alternative: queue alarms too.

**Home Assistant can serve every tier.** The owner asked for notifications through its companion
app. Priority 5 (alarms and the wake tier) is sent as a critical alert that bypasses silent and Do
Not Disturb; priority 4 is sent for immediate delivery; the rest are ordinary. Default routes are
unchanged, so it is used once it is ticked in Settings or named in `SUNNY_OS_NOTIFY_ROUTES`.
Message text that the app would obey as a command is prefixed so that it is only shown.
Alternative: keep it for the wake tier only.

**Tiers.** Information goes to Discord, important to ntfy; routing is stored and editable in
Settings, and either tier may use both. Approvals are important, agent errors are information. Once
a channel is configured, core pushes these. An approval held during sleep is still sent after
waking, even if it was resolved meanwhile.

**At most once over retrying.** Only refused connections, 429 and 5xx are retried (three attempts,
after 1 and 5 minutes). A timeout is not, because the message may have arrived. A send cut off by a
restart is marked failed.

**Rate limits** are per channel (Discord 20 and ntfy 10 per 10 minutes). Over the limit,
information is dropped and recorded, important waits. Test sends ignore sleep, count toward the
limit and are capped at 10 a minute. History is kept 30 days.

## Alarms and reminders

**One-time only.** Repeating alarms are not built. They are separate from the sleep engine's wake
alarm.

**Fire once.** The row changes to fired and the notification is recorded in one transaction. A time
missed while core was stopped fires once at the next start, marked late after 2 minutes.

**Times are parsed in core by rules, with no model,** and saved only after the result is shown.
Anything not fully understood is rejected. A bare hour on another day reads 7 to 12 as morning or
noon and 1 to 6 as afternoon; for today it is the next time that hour comes. Before 05:00,
"tomorrow" means later that calendar day. A weekday that has passed means next week. Numeric dates
are month/day. A time skipped by a clock change moves forward with a note; a repeated one uses the
first occurrence still ahead. "Half past 7" and spelled-out minutes are not understood.

**Closed to the kiosk.** Reading needs `read`, changes and parsing need `chat`. Alarm text never
reaches a kiosk socket.

## Capabilities

**One registry, checked every 15 minutes with read-only calls.** Garmin is never logged in to for a
check; its state comes from the last sync. Key expiry is only what you declare in
`SUNNY_OS_KEY_EXPIRY`, because the providers do not report it here. Error text has configured secret
values removed, and unexpected errors keep only their type. `POST /api/capabilities/check` and
changing routes need `admin`.

## Deploy

**One variable moves core between hosts:** `SUNNY_OS_HERMES_HOST`.

## CI

**The Rust build is cached** with `Swatinem/rust-cache@v2`, pinned by major tag like the other
actions. It keeps dependencies, not Sunny OS's own crate. A new Rust release or a change to
`Cargo.toml` or `Cargo.lock` changes the key, so the next run may build from cold.

**A newer push cancels the older run of the same pull request.** Runs on `main` are never cancelled.

**`desktop` is skipped when a pull request only touches files it never reads:** `apps/core`,
`deploy`, `docs`, `e2e`, `AGENTS.md`, `CLAUDE.md`, `README.md`, `playwright.config.ts`,
`pyproject.toml` and `uv.lock`. The list names what is unused, so a new file runs the job until
someone adds it. It runs on every push to `main`, and if the filter itself fails. Checked on
2026-11-29: `pnpm install` and `pnpm build` pass with those paths removed, and the Rust sources and
Tauri config point outside `src-tauri` only at `apps/web/dist`. If the desktop build starts reading
one of them, take it off the list in `ci.yml`. Alternative: `paths` on the workflow trigger, which
would skip every job.

**Playwright stays at one worker,** because the tests share one seeded database.

## Asking Sunny

**Answers come from a listed set of documents only** (`assistant/docs.py`), found by word matching
with no index. A passage must hold half of the question's words. Without one, no model is called and
the answer says it is not covered. Alternative: let a model answer anything.

**Core states what is connected, from the capability registry,** and puts that above any model text.
The model gets the question, passages and states, no tools and no user data. Without Hermes, within
budget limits or on failure, the passages are shown instead. It needs `chat`, is limited to 12 a
minute per device and is closed to the kiosk.

## Project Wizard

**Three answers: name, area, goal.** The folder and files are shown before anything is written.
Names are reduced to `a-z`, `0-9` and hyphens; an existing area keeps its spelling. An existing
project folder is never touched. The root is never created in real use, and fixtures always use
their own folder under the data directory. Text only; voice and chat entry are not built. It does
not register the project with Hermes, whose API for that has not been checked.

## Network map

**Drawn from core's own settings and last checks; nothing is scanned.** Only host names and ports
are shown, never the rest of an address. Whether a host is on the tailnet, the LAN or the internet
is judged from its name or address without a lookup. It needs `read` and is closed to the kiosk.
Alternative: read the Tailscale and TrueNAS APIs, which is the later "live systems awareness" item.

**The owner lists their devices and logins** (2026-12-12). Sunny's knowledge of them was spread over
its memory and two skills, and part of it was wrong. The list lives in core and is edited on the
Network page; a device joins a machine core already calls when an address or name matches. Reading
it needs `chat`, changing it `admin`, and it is closed to the kiosk and to keys.

**A login says where its secret is kept, never the secret.** Whatever Sunny reads also reaches the
model provider, and the plan keeps secrets in Vaultwarden. Text holding a private key or one of
core's own secrets is refused; another password typed into a field cannot be recognised.

**Sunny gets the list as a Hermes skill,** `my-devices`, so chats, schedules and messaging channels
all read the same one. Core owns that skill and overwrites it, and leaves a skill of that name alone
if core did not write it. Alternatives: adding the list to each chat's first message (misses other
channels and fills the thread) or an MCP server (more to run and sign in to).

**Each login is "Sunny may use" or "yours only",** and an imported one starts as yours only. This is
an instruction to the model, not enforcement: the key on the device decides what is possible.

**The diagram is drawn from the device list** (2026-12-13). Each device says what it connects to
(another device, or the internet for the router), by cable, Wi-Fi or a VPN, and a cable's speed.
The diagram is a tree from the internet down; devices that list no connection, and hosts core calls
that are not listed, sit in a band below. Model, system, hardware and what runs on a device are
typed in. Nothing is scanned, as before. Alternative: an editor where cards are dragged into place,
like homelab-diagram, whose picture is kept by hand and goes stale when the lab changes.

**Colour says health, not network.** The r/homelab style colours each VLAN; Sunny OS's accents are
semantic. Networks are named on each card and in a table, lines are neutral, offline is red and the
device Sunny OS runs on is outlined in orange. Line width is a cable's speed; Wi-Fi is dotted and a
VPN dashed.

**One device is where core runs.** Ticking it on a device takes it off any other. Core's own folders
then show on that device, in the diagram and the map, instead of on "This machine".

**Devices with nothing under them wrap into rows of three**, reached down a line beside the rows, so
the diagram stays about one panel wide. It shrinks to fit down to three quarters of its size, then
scrolls. Sizes come from line heights and a text width estimate, not from the page, so the layout
is a pure function with tests.

**Networks are one list, replaced whole.** A device sits on one network; removing a network leaves
its devices on none. Deleting a device leaves those that connected through it with no connection.
Connections that would loop are refused.

**Sunny's copy says more**: model and system, network, what a device connects to and what runs on
it, so it knows where things are. Hardware is left out.

## Speech

**Speech services are separate local servers** with OpenAI-style endpoints, so core runs no audio
pipeline of its own. The spec's supervised child process still applies when microphone capture is
built. **Audio only goes to this machine, the LAN or the tailnet:** any other address leaves the
service off. Proxies from the environment are ignored and redirects are not followed. Recordings
are passed on and not kept. These are not language model calls, so they do not go through Hermes.
The routes need `chat` and are closed to the kiosk.

**Kokoro-FastAPI speaks and Speaches listens** (2026-12-18). One container could do both, but
Speaches takes only Kokoro's built-in voices, and the owner wanted one of Sunny's own: Kokoro-FastAPI
mixes them by weight. Two servers also means speaking never waits for dictation. Alternatives read
about and not tried: Piper (faster, for small computers), Chatterbox (needs a graphics card).

**Sunny has one voice, chosen in Settings and kept by core.** When replies are read aloud is kept on
each device, since a desk is not a phone. It starts as "when I speak": a dictated message gets a
spoken reply and a typed one stays silent. Alternative: always, which talks in a quiet room.

**The client decides when, core decides what.** The window cuts a reply at sentence ends while it is
still being written (`workspace/sentences.ts`) and asks for each piece. Core turns the markdown into
words (`speaking.py`), so every client says things the same way. Code, tables and pictures are named
rather than read or silently skipped. Square brackets are removed, because Kokoro-FastAPI reads some
as instructions (a pause, another voice) and a reply is untrusted text.

**Audio travels as base64 in JSON,** because the desktop app passes text between its window and core.
Before this, dictation could not have worked there. Speech is asked for as MP3, about a third of WAV.

**Played with Web Audio, not an audio element:** no change to the content policy, no gap between
sentences, and the loudness moves the dot in Sunny's mark. The sound device is let go a second after
the last word, so it does not keep a computer awake or a headset busy. On an iPhone the page asks to
play like music does, or the silent switch would silence it.

**Core writes short forms out before they are spoken** (2026-12-18). Kokoro reads times, money and
plain numbers well, but said "fifty-two b p m", "fifteen k m slash h", and a phone number as a range.
Units, dates, phone numbers, amounts such as $1.5M, file names and "e.g." are now words
(`speaking.py`). Alternative: Kokoro's own option for units, which covers part of this and which
another speech server would not know.

**Every piece of speech is played at one level** (2026-12-18). Kokoro's English voices were measured
from -34 to -22 LUFS, so the choice of a voice was partly a choice of loudness, and all were quieter
than music. The player brings each piece to the same level, at most 12 dB up, and a limiter catches
the peaks (`lib/level.ts`). What comes out is now within 2 dB for the quietest and the loudest voice.

**Speech made lately is kept in memory,** up to 16 MB, so hearing a reply again is instant. It is
never written to disk.

## Shopping, research search and mail

**The shopping list is its own table,** not tasks with a category: it has no dates, and bought
items come back by name. Alternative: a category on the to-do list.

**Search only proposes addresses.** The research allowlist and fetch cap still decide what is read,
as the spec requires. The topic text reaches public search engines through SearXNG. Alternative: a
paid search API, which needs a key and sends topics to one company.

**Mail is built up to the point that needs the owner** (2026-12-08): steps 1 to 3 of
[mail-design.md](mail-design.md), with its conservative defaults. No real sync, so no mail leaves
the homelab. The reader runs inside core for now; the design's separate worker comes with the sync,
and core must not mount the mail then.

## Garmin daily check

**Read from stored data, never a new Garmin call,** so it adds no sign-ins. It says whether last
night arrived and what is missing. **It sends no notification:** the spec keeps health data inside
the homelab, and ntfy.sh or Discord would carry it out.

## Compute queue

**One queue in core for every call it makes to a model or a speech server** (`compute.py`).
`Llm.ask` is the only caller of `llm.oneshot`, so every model call passes through it, and each
caller must state its class and a fixed label.

**Classes:** now (Ask, brain dump, speech routes, and a night run the owner starts, because they
are waiting for it), soon, and later (night jobs). Nothing is "soon" yet: the debrief that must be
ready before waking calls no model. Alternative: treat all night work as soon.

**Order:** highest class, then arrival. Running calls are never stopped, so a "now" call can wait
as long as one call already running. Work passed over four times takes the next free slot, then the
count starts again. Alternative: age waiting work into a higher class by time.

**One model call at a time** (`SUNNY_OS_MODEL_CONCURRENCY`, 1 to 8). Speech has one slot per
server, apart from the models. Two speech addresses with the same host and port are one server;
different names for one machine are not recognised.

**A started call runs to its end,** even if whoever asked has gone or its night job stopped. It is
paid for and its answer dropped. It is given up after 180 seconds, or when core shuts down, and then
its input is counted as spent. Alternative: cancel it, which Hermes may not honour.

**Budgets are checked as a call starts,** counting the highest possible cost of calls already
running, so queued calls cannot overspend together.

**Night time limits do not run while a job waits.** When sleep ends, an unforced job is stopped at
once, whether waiting or working, recorded as `stopped` and run again next time. A forced run is
never stopped by waking.

**A lane holds 50 waiting calls;** more are refused (429, or the docs without a model on Ask). The
queue is in memory and is empty after a restart. `GET /api/queue` needs `read`, is closed to the
kiosk and carries labels, classes and times only.

**Not ordered:** chat prompts sent with `hermes.submit`, and Hermes's own cron and subagent work,
which never pass through core. Ordering those needs support in Hermes.

**The app takes the brand colours** (2026-11-29). Paper Sunrise replaces dark glass at the user's
request: deep navy grounds, paper text, gold for what waits on you, orange for Sunny, red for alerts.
The iridescent seam, grain and vignette are gone. Orange and gold sit closer together than the old
yellow and blue, so state keeps its text label and is not told by colour alone. Still dark only.
The animated avatar came later (next).

**The sidebar mark shows state** (2026-11-30). It follows `brand/avatar.html` with the heavier lines of
the small mark: grey when offline, gold and pulsing while an approval waits, red after an agent
error until something newer happens, the letter alone while sleeping, and the dot circling while an
agent works or writes a reply. Listening and
speaking are left out, since the app has no microphone capture. Reduced motion shows still poses.
It is not shown on phones, where the sidebar logo is hidden, or on the kiosk.

**The Pi updates itself when asked** (2026-12-04, owner's choice). "Check for update" in Settings or
on the screen leaves a wish in core. A timer on the Pi reads it over HTTPS with a key that can do
nothing else, and runs what is written on the Pi: `apt-get update`, and for an install
`apt-get upgrade` and a restart of the screen. Core opens no connection to the Pi and cannot send
it a command. The updater and the kiosk script are never replaced remotely. The screen's own pages
come from core, so a new Sunny OS needs only a reload there.

**A password replaces device tokens** (2026-12-04, owner's choice; replaces the per-device tokens
in `docs/SPEC.md`). One owner signs in with a username and password, set only at a terminal, so no
page can change it. Signing in makes a session that lapses after 30 days unused. The Pi screen and
the iPhone shortcuts keep a key, limited to the kiosk or to sending signals; Settings and the
command line make no other kind. Setting the password ends every session and every older token that
could do more. Until it is first set, older tokens keep working, so an upgrade locks nobody out.
A dashboard layout belongs to the kind of sign-in, so it survives signing in again. An open
socket follows the same 30-day rule, and activity on it counts as use. Password tries are limited
per source address. A phone key sends only what the shortcuts send; a
Pi screen is sent only the widgets it shows, and its taps are limited. A key is not tied to an
address, since a device may reach core over IPv4 or IPv6; Settings shows the last one instead.

**Pages are markdown files, and the database is only an index** (2026-12-18, owner's choice). The
vault folder holds the truth. `pages/store.py` keeps a search index, the links between pages and
earlier versions in SQLite. The index can be rebuilt from the files; the versions cannot, so a lost
database loses undo history but no text. Versions are in the database rather than in Git because the
container has no Git and the vault may be a share that other programs write to.

**A save says which version it was written from** (2026-12-18). When the page changed meanwhile,
changes to different lines are merged and changes to the same lines keep the second text as a page
of its own. Alternative: the last save wins, which loses text without saying so.

**The editor edits the markdown itself** (2026-12-18). CodeMirror shows bold as bold and hides the
marks, but what is saved is exactly what was typed. A block editor such as ProseMirror would turn
the file into its own model and back, and rewrite parts of notes made in Obsidian. The editor sits in
a shadow root, where its styles are allowed by the content security policy.

**Sunny has its own calendar, and it is the one that counts** (2026-12-18, owner's choice). Events
are pages with a `start` property. Linked calendars are shown beside them, read only. Blocks approved
in a debrief now go there as well. Adding events to Google Calendar comes later.

**Sunny's questions are shown instead of skipped** (2026-12-18, owner's request). Core used to answer
every clarifying question with a skip, because it had no card for them. They are skipped only while
the owner sleeps. The rule "look first, then ask one question" is a skill for Hermes
(`deploy/hermes/figure-it-out`), because how Sunny thinks belongs to Hermes and not to core.

**A database is a page, and its rows are the pages inside it** (2026-12-18). Cells are the rows'
properties, and the columns and views are one `database` property of the page. Nothing is kept
anywhere else, so Obsidian, assistants and a moved file all agree. It answers the open question from
October on where views live. Alternative: Obsidian's `.base` files, which put views in a second file
in a format that is still changing.

**Filters, sorting and totals are worked out in the browser** (2026-12-18). One person's database is
small, and this way a view changes without a request.

**Files travel as base64 in JSON** (2026-12-18). The desktop app passes only text between its window
and core. It costs a third more to send, so a file can be at most 20 MB.

**The properties are hidden from the text and protected** (2026-12-18). They are edited above the page.
Selecting everything and deleting it leaves them, since they can hold a whole database's columns.

**Emoji are the owner's own** (2026-12-18). The interface still uses none and offers none: an icon is
typed, or picked from the computer's own emoji list.

**Notices sit at the foot of the page** (2026-12-18). At the top right they covered the buttons most
pages have there, for as long as ten seconds.

**Assistants reach the workspace from outside, with a key each** (2026-12-18, owner's choice). Sunny
gets no private way in: it uses the same MCP server as Claude, so the workspace works with no model
at all. An assistant key opens `/mcp` and nothing else. Assistants write directly rather than
proposing changes, because the owner asked for a workspace Sunny can write in; versions and the
trash make every change reversible.

**The MCP server may have an address on the internet, and is the only thing that may** (2026-12-18,
owner's choice, an exception to "no public ports" in [PLAN.md](PLAN.md)). The Claude apps on the web
and phone call from Anthropic's servers, so they cannot use the tailnet. It is a second port that
serves nothing else, off by default, limited to the addresses Anthropic publishes, with a key. Those
addresses are shared by every Claude user, so the key is what protects it. Alternative: a sign-in
with OAuth, which is more code facing the internet for one person's one connector; a custom
connector can send a fixed header instead.

**An assistant's edit is in the page at once and shown over a few seconds** (2026-12-18). Hermes and
Claude send each edit whole, so there are no single words to pass on. The editor plays the change
back behind a cursor with the assistant's name, and the server asks assistants to write long pages
one section at a time. Only the showing is slow: typing and saving never wait for it.

**The calendar feed's address is its key** (2026-12-18). Calendar apps cannot sign in, so the address
holds a random secret. It is off until made, can be replaced or turned off, and works on the tailnet
only.

**The empty dashboard space shows the compute queue** (2026-11-30, owner's choice). The widget
reads `/api/queue` itself rather than being a polled source, so the kiosk, which core does not let
read the queue, is not sent it.

**Claude is an option Hermes holds, not core** (2026-11-30, owner's choice). `sunny-pack` has an
`ask-claude` plugin: a Hermes tool that runs `claude -p` with no tools, and a rule in its
description saying when to use it. Core still sends every model call through Hermes.

**Split chats are started by the owner and linked by Sunny OS** (2026-11-30). A chat can be
split into up to four new chats, one per written task, only from a dialog the owner confirms. At
most four split chats run at once, and a split chat cannot be split again. Each is created with
`parent_session_id`, in the parent's folder, and gets only its task. Sunny OS keeps the link in its
own database, so it does not depend on how Hermes lists related chats. Not included: sending a
report back to the parent, a spending limit for one split, or narrower tools for the new chats,
which Hermes's `session.create` does not offer.

**Subagents are shown and controlled, not started** (2026-11-30). Sunny OS lists what Hermes
reports as running, shows the end of a child's output, and can stop it, add an instruction or pause
new ones. The page asks every three seconds while open. Hermes takes controls only for children of
a session this connection is attached to; others are listed read-only. Closed to the kiosk; reading
the list needs `read`, everything else `chat`.

**Darker, with orange highlights** (2026-11-30). At the user's request the grounds are near-black
navy, and orange marks everything you pick or press: primary buttons, selection and focus. Gold now
means only that something waits for you.

**One bad calendar link no longer hides the others** (2026-11-29). Events come from every link that
answers; the fetch fails only when none does. The Settings check still reports an error if any link
fails, naming it by its position and never by address. The Today and debrief views do not mark that
a calendar is missing.

**A chat with no message yet is served from the live session** (2026-11-29). Hermes stores a new
chat with its first message, so until then Sunny OS shows it empty and renames it with
`session.title`. It cannot be pinned yet. Stored chats are renamed and pinned with the revision
from `mutation-snapshot`; a refused write is reported, not retried.

**Approval cards are checked against Hermes** (2026-11-29). Hermes tells other viewers nothing when
an approval is answered, so each watch pass re-reads the open requests of sessions that have a card
and drops those no longer open, along with cards of sessions that ended. A card can linger for about
five seconds. Git files show a letter from Hermes's flags (`M`, `?`, `U`) and no per-file counts.

**The calendar, to-dos, shopping and projects are views of the Workspace tab** (2026-12-18, owner's
request). They keep their own addresses, shortcuts and titles, so links from chats, notices and the
dashboard still work. The tab stays in place while its views change, which keeps the page tree's folds
and scroll. Code projects of Hermes stand under the owner's own on one page, since both are what the
owner calls a project.

**Notion comes in from its export, not through its API** (2026-12-18). The export holds every page,
row and file in one zip, needs no key to the owner's Notion, and passes no model. The API would add
icons, covers, colors and view filters, at the price of a token and one request for every few
blocks. Each page keeps its Notion number as a property, so an import can be repeated. Column kinds
are told from the values, because the CSV does not name them: a wrong guess is changed in the column's
settings and loses nothing.

**Formulas are worked out in the client, by a reader of their own** (2026-12-18). It knows Notion's
way of writing them and nothing else: no `eval`, no access to the page. Core keeps the text. The price
is that assistants see a formula, not its answer.

**Everything in a page stays markdown that other editors can open** (2026-12-18). Columns are a quote
with `[!columns]`, synced sections are Obsidian's `![[Page#Heading]]`, comments its `%%words%%`,
equations `$`. In Obsidian, columns read as one quote and buttons as a code block; nothing is lost.

**Frames of other sites: six named sites, and only after a press** (2026-12-18). Until now no page
could open a frame at all. The content security policy names the hosts, the frame is sandboxed, and
nothing loads before the owner presses Show. Players refuse to start without a referrer, so they get
the address of Sunny OS without the page's path.

**A synced section is read in its copies and edited at its source** (2026-12-18). Notion lets every copy
be edited. Here two pages would then save one text, with each page's own versions, offline drafts and
locks in the way. One click on its name opens the source.

**Categories live in the top folder's contents file, not on each page** (2026-12-22, owner's
request). They are sections of the sidebar, like Notion's, and only pages at the top are sorted into
them. Kept beside the top folder's own order, they can hold folders that have no page and folders
Sunny OS writes, and changing one rewrites one file instead of every page in it. A page renamed at
the top keeps its category; one moved inside another page leaves it. Alternative: a `category`
property on each page, which Obsidian would show, but which a folder without a page cannot have.

**A recipe book is a database that starts with the owner's Notion columns** (2026-12-22). The names
are those the Notion import gives their own recipe database, so an imported one and a new one read
the same way. Ingredients and steps are written in the page, not in properties, so they can be
lists and checked off.

**Narrowing a database by search and chips is not saved** (2026-12-22). Saved filters are a view's;
the chips are for finding a recipe now. A new row gets the picked chips, so it stays in sight.
