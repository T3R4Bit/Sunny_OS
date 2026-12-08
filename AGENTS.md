# Sunny OS: working in this repo

Source of truth: [docs/SPEC.md](docs/SPEC.md). Do not edit it. Current state and next steps:
[docs/HANDOFF.md](docs/HANDOFF.md). Scope planned after v0: [docs/PLAN.md](docs/PLAN.md).

## Commands

| Task                                 | Command                                                       |
| ------------------------------------ | ------------------------------------------------------------- |
| Install                              | `pnpm install` and `uv sync`                                  |
| Run core                             | `uv run core` (set `SUNNY_OS_FIXTURES=1` for no credentials) |
| Run web                              | `pnpm dev` (Vite on 5173, proxies `/api` to 8787)             |
| Run in Docker                        | `docker compose -f deploy/docker-compose.yml up --build`      |
| Regenerate API client and CSS tokens | `pnpm gen`                                                    |
| Lint / format                        | `pnpm lint` / `pnpm format`                                   |
| Typecheck                            | `pnpm typecheck`                                              |
| Tests                                | `pnpm test`                                                   |
| Budgets (after build)                | `pnpm budgets`                                                |
| End-to-end and screenshots           | `pnpm build` then `pnpm e2e`                                  |
| Set the sign-in password             | `uv run core set-password`                                    |
| Require a code on new devices        | `uv run core set-2fa`                                         |

Install the Git hooks once with `uvx pre-commit install`. On Windows, `pnpm e2e` drives the installed
Chrome, or Edge without it; CI downloads Playwright's Chromium. The built desktop app can be driven
against a fixture core with a password set: `node scripts/desktop-smoke.mjs <url> <username>`.

## Layout

| Path           | Contents                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------- |
| `apps/core`    | FastAPI service: auth, Hermes proxy, sleep engine, debriefs, adapters, scheduler, event bus |
| `apps/web`     | React + Vite UI, shared by web, desktop and kiosk                                           |
| `apps/desktop` | Tauri 2 shell: keychain, idle/lock/sleep signals, tray, the connection to core              |
| `packages/ui`  | `tokens.ts` (the only place for design values), glass primitives, widget and chart kits     |
| `packages/api` | Client generated from core's OpenAPI schema                                                 |
| `deploy`       | Docker, Pi kiosk script, HTTPS notes                                                        |
| `docs`         | SPEC, PLAN, PROGRESS, DECISIONS, BLOCKERS, hermes-contract, ios-shortcuts, screenshots      |

## Ground rules

- Keep `docs/HANDOFF.md`, `docs/PROGRESS.md`, `docs/DECISIONS.md` and `docs/BLOCKERS.md` current.
- Commit after each milestone with a clear message. Never commit secrets; update `.env.example`.
- Do not invent Hermes API shapes. Every endpoint, WebSocket message and RPC goes in
  `docs/hermes-contract.md` with file paths and line numbers at the pinned tag.
- Every external source sits behind an adapter with a fixture implementation. With
  `SUNNY_OS_FIXTURES=1` the whole app runs with no credentials.
- When something only the owner can provide is missing, record it in `docs/BLOCKERS.md` and
  continue.

## Conventions

- Clients talk only to core. Hermes credentials never reach a client. All LLM calls go through Hermes.
- One WebSocket per client carries live data. No per-widget polling in clients.
- Notifications go through `Notifier`, which holds them while sleeping; only the owner's alarms and
  test sends bypass that.
- Time-dependent code takes a `Clock`; file lived-day records under `logging_day()` (05:00 boundary).
- `sunny_os_core/money` is read-only: GET routes and GET requests only (enforced by test).
- Health hints state facts: no "should", no "!", no emoji (enforced by test).
- Agent output is untrusted: render it through the `Markdown` component only.
- UI: values come from tokens; accents are semantic; at most 4 blur layers on screen, never nested;
  motion 120-200 ms on transform/opacity; no emoji, no greetings; empty states state facts.
- After changing API schemas run `pnpm gen` and commit the output.
