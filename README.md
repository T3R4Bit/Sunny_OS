# Sunny OS

A self-hosted command center for one person and their AI assistant. Notes, projects,
calendar, to-dos, chats, alarms, health and a homelab map in one app, on the web, as a Windows
desktop app, on a phone and on a Raspberry Pi screen. The assistant, Sunny, runs on
[Hermes Agent](https://github.com/NousResearch/hermes-agent).

- **One user.** There are no accounts, teams or sharing.
- **Private by design.** Core answers only your [Tailscale](https://tailscale.com) network and the
  machine it runs on.
- **Works without anything connected.** Every outside service sits behind an adapter with sample
  data, so you can try the whole app first and connect things one at a time.
- **Early.** It is built for its owner's homelab first. Expect rough edges and breaking changes, and
  read [docs/BLOCKERS.md](docs/BLOCKERS.md) for what each part needs.

![Dashboard on fixture data](docs/screenshots/dashboard.png)

Setting up another device or picking the work back up: [docs/HANDOFF.md](docs/HANDOFF.md).

## Try it with no credentials

With Docker:

```sh
docker compose -f deploy/docker-compose.yml up --build
```

Or from source (Node 26, pnpm 12, uv; uv fetches Python 3.12):

```sh
pnpm install
uv sync
pnpm build
SUNNY_OS_FIXTURES=1 uv run core
```

```powershell
$env:SUNNY_OS_FIXTURES='1'; uv run core
```

Open <http://localhost:8787>. Fixture mode signs you in by itself and says "fixture data" in the
sidebar. `/kiosk` shows the Pi view; open it in a private window, since the first sign-in decides a
browser's device type.

For front-end work run `uv run core` and, in a second terminal, `pnpm dev`, then open
<http://localhost:5173>.

## Pages

Dashboard (`E` edits the layout, scroll down for Deep Stats), Workspace (pages, Calendar, To-dos,
Shopping and Projects), Debrief, Observer, Ask, Alarms, Money, Health, Chats and Settings. [docs/GUIDE.md](docs/GUIDE.md) says what each does. `Ctrl K` reaches every page and action.

## Real use

1. Read [docs/BLOCKERS.md](docs/BLOCKERS.md) and gather the values.
2. On the Docker host: `cp deploy/.env.example deploy/.env`, fill it in, then
   `docker compose -f deploy/docker-compose.yml up --build -d`.
3. Put HTTPS in front: [deploy/https.md](deploy/https.md).
4. Set your sign-in: `docker compose -f deploy/docker-compose.yml exec core core set-password`
5. Check Hermes: `docker compose -f deploy/docker-compose.yml exec core core hermes-check`
6. iPhone: [docs/ios-shortcuts.md](docs/ios-shortcuts.md).
7. Pi: `bash deploy/pi-kiosk.sh https://<core-host>/kiosk`, then, for **Check for update**,
   `bash deploy/pi-updater.sh https://<core-host>` with `deploy/pi-update.py` beside it.

When Hermes runs on another machine, set `SUNNY_OS_HERMES_HOST` to its address.

## Desktop app (Windows)

Download the newest installer:
<https://github.com/T3R4Bit/Sunny_OS/releases/latest/download/sunny-os-setup.exe>.

To build it yourself instead you need Rust and the Visual Studio C++ build tools.

```sh
cd apps/desktop
pnpm app:build     # installer under src-tauri/target/release/bundle/nsis
pnpm app:dev       # development
```

The first start asks for core's address, your username and your password. Closing the window keeps
the app in the tray so idle and lock signals continue.

## Updates

Each merge to `main` publishes a new core image, `ghcr.io/t3r4bit/sunny-os-core:latest`, and the
signed desktop installer, which is also on the
[Releases page](https://github.com/T3R4Bit/Sunny_OS/releases). The installer needs no
sign-in, and neither does the image once its package is set to public on GitHub.

### Server (TrueNAS)

[deploy/sunny_update.py](deploy/sunny_update.py) updates core when there is something newer and
otherwise does nothing. It times the update, and when the new version is not healthy within five
minutes it saves what core printed, goes back to the previous version and never tries that one
again. Set it up once, in the TrueNAS shell:

```sh
curl -fsSL https://raw.githubusercontent.com/T3R4Bit/Sunny_OS/main/deploy/sunny_update.py | python3 - install
```

That puts the script in an `update` folder beside the app's settings and adds a cron job, "Sunny OS
update", that runs it as root. The job starts switched off: switch it on and set its time under
System > Advanced Settings > Cron Jobs, or pass `--schedule "30 4 * * *"`. Run Now there, or Sunny,
starts it at any time.

- **Sunny** starts the same job with `midclt call cronjob.run`, using the NAS login it already
  has, and reads the result afterwards. Its instructions are the skill in
  [deploy/hermes/sunny-os-update](deploy/hermes/sunny-os-update/SKILL.md).
- **Results** show in Settings > About > Server updates. A notice goes out when an update
  finishes, or when it fails and goes back.
- Each update pins core to the exact image it installed, in the app's compose file. Saving the app
  in TrueNAS no longer updates it; the script does. Writing the compose file through the TrueNAS
  API drops its comments.
- Hermes restarts with core, as it does when the app is saved.

On a Docker Compose host run `sh deploy/server-update.sh` from the checkout instead: it pulls
`main` and rebuilds when it changed, and again on the next run if a build failed. It has no timing
or revert.

### Desktop app

When it starts it offers the version core carries, if that is newer: **Update now** or **Not
now**. Not now keeps the current version until the next start; Settings > Desktop app installs it
at any time. The installer's signature is checked before it runs. The app takes its update from
core, so it updates after the server does.

## Development

| Task | Command |
| --- | --- |
| All checks | `pnpm check` |
| Tests | `pnpm test` |
| End-to-end, screenshots, browser budgets | `pnpm build` then `pnpm e2e` |
| Desktop shell tests | `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml` |
| Regenerate the API client and CSS tokens | `pnpm gen` |

See [AGENTS.md](AGENTS.md) for layout and rules, [docs/DECISIONS.md](docs/DECISIONS.md) for why
things are as they are, and [docs/PROGRESS.md](docs/PROGRESS.md) for status and measured budgets.

## Security model

- Core refuses any source address outside the tailnet and loopback. One separate port, off by
  default, can let the Claude apps reach the workspace and nothing else
  ([deploy/assistants.md](deploy/assistants.md)).
- You sign in with a password, set at a terminal with `core set-password` and stored as a scrypt
  hash. A sign-in lapses after 30 days unused and can be ended in Settings. The web keeps it in an
  httpOnly, Secure, SameSite=Strict cookie; the desktop keeps it in the OS keychain.
- `core set-2fa` adds a one-time code from an authenticator app, asked once on each new device.
- The Pi screen and the iPhone shortcuts cannot type a password, so each has a key that can only
  show the kiosk or only send signals.
- Hermes credentials stay in core.
- Money is read-only and never reaches a kiosk.
- Agent output is rendered as sanitised markdown; links ask before opening; the CSP allows no
  inline script and no remote origin.

## Licence

[MIT](LICENSE). Hermes Agent and the other services it connects to have their own licences.
