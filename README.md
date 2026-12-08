# Sunny OS

A personal command center for Sunny, an assistant that runs on Hermes Agent. One user, a homelab,
nothing exposed publicly.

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

Dashboard (`E` edits the layout, scroll down for Deep Stats), Debrief, Observer, Ask, Alarms,
Projects, Money, Health, Chats and Settings. [docs/GUIDE.md](docs/GUIDE.md) says what each does. `Ctrl K` reaches every page and action.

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

To run on `sunshine-m700` instead of TrueNAS, change `SUNNY_OS_HERMES_HOST`.

## Desktop app (Windows)

Needs Rust and the Visual Studio C++ build tools.

```sh
cd apps/desktop
pnpm app:build     # installer under src-tauri/target/release/bundle/nsis
pnpm app:dev       # development
```

The first start asks for core's address, your username and your password. Closing the window keeps
the app in the tray so idle and lock signals continue.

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

- Core refuses any source address outside the tailnet and loopback.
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
