# Hermes compatibility: installed 0.23.3 against Sunny OS

Checked 2026-11-28. Sunny OS code at branch `docs/post-v0-plan`, commit `9200227`. Everything below was
read from source unless marked **L**. No Hermes code was run or installed.

**Update 2026-11-29:** problems 1 and 2 are fixed in the adapter after that commit, tested against a
local stand-in only. The rest of this report, including its table and `real.py` line numbers,
describes `9200227`. Problem 3 (rename and pin) and opening a new chat that has no message yet
were fixed the same day, tested against a stand-in only. Problems 4 to 6 were fixed after that,
also against a stand-in only.

## Verdict

**Needs fixes. Upgrading to v0.23.4 is not required and fixes none of them.** The connection, token
sign-in and most reads fit 0.23.3. These do not work as written, in either version:

| #   | Problem                                                                                                           | Effect                                                                                                        | Fix                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A configured profile that does not exist (`school`, `finance`) fails every call that names it                     | Session watching stops completely, the Projects page returns 502, usage and the all-profile chat list fail    | Set `SUNNY_OS_HERMES_PROFILES=default` (setting only). Then make the adapter skip unknown profiles                                          |
| 2   | Sunny OS answers every non-approval server request with error `-32601`, and Hermes treats that as the answer      | Opening Sunny OS can cancel a `clarify`, `sudo`, `secret` or vault prompt in your browser or desktop app     | Answer `4404` ("not shown") instead                                                                                                         |
| 3   | `PATCH /api/sessions/{id}` needs `request_id` and `expected_revision`                                             | Renaming and pinning a chat always fail with `409 client_upgrade_required`                                    | Read `runtime_revision` from `GET /api/sessions/{id}/mutation-snapshot`, then send both fields                                               |
| 4   | Stored messages come back as database rows (`id`, `tool_name`), not the `row_id`, `name`, `context` shape read    | In a reopened chat every tool call is named "tool" with no context                                            | Read `id` and `tool_name`, and `display_content` when present                                                                                |
| 5   | Git status files carry flags (`staged`, `unstaged`, `untracked`, `conflicted`), no `status`, `added` or `removed` | Every changed file shows `?` and +0 -0. Branch and total counts are right                                     | Derive the status letter from the flags; drop per-file counts                                                                                |
| 6   | An approval answered elsewhere sends no cancel to other viewers                                                   | The card stays in Sunny OS; answering it does nothing but shows as resolved                                   | Re-read `open_requests` for watched sessions, and drop cards of sessions that disappear                                                      |

Fix 1 before relying on anything live. Fix 2 before or with it: today problem 1 stops Sunny OS from
attaching to other clients' sessions, which hides problem 2.

### Options and risks

| Option               | What you get                                          | Risks                                                                                                                                                                                                                                                                                                  |
| -------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Use as is            | Reads mostly work with the profile setting at default | Problem 2 can silently cancel prompts on your other clients. Problems 3 to 6 remain. With the three-profile setting, approvals from other clients never appear                                                                                                                                         |
| Apply the fixes      | The listed problems addressed on your current version | Adapter changes are untested against a live Hermes until you try them. The rename path is forwarded to the running gateway, which was not traced. Standalone-dashboard limits below remain                                                                                                             |
| Upgrade to `v0.23.4` | Installed version equals the pinned tag               | Fixes nothing above. Restarts a running service (the last boot was unclean). 1143 commits, of which only the contract-related files were reviewed; the config schema stays 54, store migrations and rollback were not checked. The TrueNAS update button offers the catalog's latest, check it first |

### A limit that no fix here removes

Port 9119 is the standalone `hermes dashboard` process. `session.active_list` lists only sessions
inside that process, so turns run by the gateway (messaging platforms, API server, cron) are not
visible live, and their approvals do not reach Sunny OS
(`tui_gateway/methods_session.py:1042`; the composed-gateway mode is set only at
`gateway/run_api.py:99` → `110`). Whether sending a prompt to a gateway-owned session works is
unverified.

## Which source your version is

**Commit `caafe5389ae585ef77387a962aee05b1bcf17029`, tag `v0.23.3`. Confidence: high.**

- The version comes from the install stamp (`hermes_cli/version_info.py:28`,
  `hermes_cli/web_routers/status.py:504 → 508`), not `pyproject.toml`, which says `0.0.0`.
- `__release_date__ = "2026.9.24"` (`hermes_cli/__init__.py:5`) is the same in `v0.23.3` and
  `v0.23.4`, so the reported release date does not identify a build.
- `docs/DECISIONS.md` is right: tag `v2026.9.24` (`f97608f1`) is 0.21.5. It is an older ancestor of
  `v0.23.3`.
- The TrueNAS catalog's Hermes app 1.0.42 pins the image digest that the `v0.23.3` tag records
  (`sha256:3e9fe4c6…`). Config schema 54 and the `peer_access` and `import_keep_host` status keys
  also fit.
- Open doubt: a development build between the two tags would also report 0.23.3. The running image
  digest was not read. The app version shown in TrueNAS would settle it.

## The table

Paths are in `NousResearch/hermes-agent`. Evidence is `path:line in v0.23.3 → line in v0.23.4`; one
number means both match. **Status** compares the installed 0.23.3 with the pinned `v0.23.4` for that
item: `same`, `changed`, `missing` (not in 0.23.3) or `unverified`. **Sunny OS** says whether the
adapter fits 0.23.3. **L** means `docs/HANDOFF.md` and `docs/hermes-contract.md` record it passing
`hermes-check` live; that run was not repeated here.

| Contract item                                                | Status     | Evidence                                                                                                                          | Sunny OS                                                                                                       |
| ------------------------------------------------------------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Auth: token from env, `file:` form, random if unset          | same       | `hermes_cli/web_server_session_token.py:16`, used at `hermes_cli/web_server.py:226 → 229`                                         | ok, **L**                                                                                                      |
| Auth: provider registration, 32-char warning, disable switch | same       | `plugins/dashboard_auth/session_token/__init__.py:144` (the contract's `:122` is `verify_session`)                                | ok                                                                                                             |
| Auth: REST bearer                                            | same       | `hermes_cli/dashboard_auth/middleware.py:265`                                                                                     | ok, **L**                                                                                                      |
| Auth: WebSocket `?token=`                                    | same       | `hermes_cli/web_server_chat.py:311`                                                                                               | ok, **L**                                                                                                      |
| Auth gate on non-loopback bind                               | same       | `hermes_cli/web_server_boundary.py:111 → 113`                                                                                     | ok (live status: `auth_required`)                                                                              |
| Endpoint `/api/ws`, `handle_ws`                              | same       | `hermes_cli/web_routers/chat_ws.py:650`; `tui_gateway/ws.py:433 → 439`                                                            | ok, **L**                                                                                                      |
| Frame: `gateway.ready`                                       | same       | `tui_gateway/ws.py:660 → 666`                                                                                                     | ok                                                                                                             |
| Frames: result, error                                        | same       | `tui_gateway/server.py:747`, `:751`                                                                                               | ok                                                                                                             |
| Frame: event                                                 | same       | `tui_gateway/server.py:575`                                                                                                       | ok                                                                                                             |
| Frame: server request and response                           | same       | `tui_gateway/server_requests.py:96`, `:302`                                                                                       | ok for approvals                                                                                               |
| `gateway.ping`                                               | same       | `tui_gateway/ws.py:710 → 716` (the contract's `:97` is not the handler)                                                           | not sent by the adapter                                                                                        |
| Unknown parameter key → `4000`                               | same       | `tui_gateway/contracts/registry.py:136`; `tui_gateway/rpc_dispatch.py:30`                                                         | ok: every key sent exists in 0.23.3                                                                            |
| `client.capabilities`                                        | changed    | `tui_gateway/contracts/liveness.py:56 → 71` (0.23.4 adds `client` and `client_activity`)                                          | ok: only `server_requests` is sent                                                                             |
| `projects.tree`                                              | same       | `tui_gateway/contracts/projects_pets.py:296`; `tui_gateway/methods_config.py:137`; fields `tui_gateway/project_tree.py:367`       | ok for existing profiles, **L**; unknown profile breaks (problem 1)                                            |
| `projects.project_sessions`                                  | same       | `tui_gateway/methods_config.py:152`; row `tui_gateway/methods_projects.py:335`; lane `tui_gateway/project_tree.py:252`            | ok                                                                                                             |
| `session.create`                                             | same       | `tui_gateway/contracts/sessions.py:150`; `tui_gateway/methods_session.py:381`                                                     | ok                                                                                                             |
| `session.resume`                                             | same       | `tui_gateway/contracts/sessions.py:201`; `tui_gateway/methods_session.py:945`                                                     | ok: only `session_id` is read. Resume refusals (gateway-owned sessions) unverified                             |
| `session.activate` adds a viewer                             | same       | `tui_gateway/methods_session.py:1054`; `tui_gateway/transport.py:143`                                                             | ok, but exposes problem 2                                                                                      |
| `session.active_list`                                        | same       | `tui_gateway/contracts/sessions.py:291`; row `tui_gateway/session_registry.py:664 → 668`                                          | partial: no `profile` sent or returned, so watched sessions show as `default`; `source` is listed but not set  |
| `session.interrupt`                                          | changed    | `tui_gateway/methods_session_interrupt.py:70 → 81` (0.23.4 adds `resume`)                                                         | ok                                                                                                             |
| `session.workspace.move`                                     | same       | `tui_gateway/contracts/sessions.py:370`; `tui_gateway/methods_session.py:998`                                                     | ok                                                                                                             |
| `prompt.submit` and its statuses                             | same       | `tui_gateway/contracts/prompt_voice.py:26`, `:57`, `:83`; `tui_gateway/methods_prompt.py:856`                                     | ok                                                                                                             |
| `approval.respond`                                           | changed    | `tui_gateway/contracts/prompt_voice.py:345 → 347` (0.23.4 adds `reason`); `tui_gateway/methods_prompt.py:1369`                    | not sent: core answers on the request frame                                                                    |
| `llm.oneshot`                                                | same       | `tui_gateway/contracts/sessions.py:811 → 814`; `tui_gateway/methods_session.py:1249`; `agent/oneshot.py:86`                       | ok, but with no `task` or `profile` it uses the title-generation auxiliary model and its 60 s limit            |
| Live session statuses                                        | same       | `tui_gateway/contracts/sessions.py:64`                                                                                            | ok                                                                                                             |
| Server request `approval`: base params, choices              | same       | `tui_gateway/contracts/server_requests.py:166`, `:173 → 184`, `:195 → 234`; `tui_gateway/server.py:692`                           | ok                                                                                                             |
| Approval params `kind`, `path`, `host`, `risk`               | missing    | `tui_gateway/contracts/server_requests.py:184` in 0.23.4 only                                                                     | ok: all optional to the adapter                                                                                |
| Approval answer `{choice}`                                   | changed    | `tui_gateway/contracts/server_requests.py:190 → 226` (0.23.4 adds `reason`)                                                       | ok                                                                                                             |
| Other server requests answered `-32601`                      | same       | `tui_gateway/server_requests.py:131`, `:302`                                                                                      | **broken** (problem 2)                                                                                         |
| Event `message.start`                                        | same       | `tui_gateway/contracts/events.py:150`                                                                                             | ok                                                                                                             |
| Event `message.delta`                                        | same       | `tui_gateway/contracts/events.py:164`, `:178`                                                                                     | ok: `offset` and `segment` exist but are ignored                                                               |
| Event `message.complete`                                     | changed    | `tui_gateway/contracts/events.py:305 → 307` (0.23.4 adds `paused`)                                                                | ok                                                                                                             |
| Events `tool.start`, `tool.complete`                         | same       | `tui_gateway/contracts/events.py:413 → 415`, `:433 → 435`; `tui_gateway/tool_progress.py:283`, `:331`                             | ok. Core reads `args` from `tool.complete`; the contract omits it. Hermes tool-progress settings can drop events |
| Event `error`                                                | same       | `tui_gateway/contracts/events.py:120`                                                                                             | ok                                                                                                             |
| Event `session.title`                                        | same       | `tui_gateway/contracts/events.py:364 → 366`                                                                                       | ok                                                                                                             |
| Event `approval.cancelled`                                   | same       | `tui_gateway/contracts/events.py:575 → 577`                                                                                       | ok                                                                                                             |
| Event `request.cancel`                                       | same       | `tui_gateway/contracts/server_requests.py:387 → 426`                                                                              | partial (problem 6)                                                                                            |
| Events `sessions.changed`, `projects.changed`, `cron.changed` | same      | `tui_gateway/contracts/events.py:862 → 864`, `:864 → 866`, `:861 → 863`; `tui_gateway/change_watcher.py:461`                      | ok; delivery on 9119 not observed                                                                              |
| `GET /api/status`                                            | same       | `hermes_cli/web_routers/status.py:558 → 562`                                                                                      | ok, **L** (also read live for this report)                                                                     |
| `GET /api/system/stats`                                      | same       | `hermes_cli/web_routers/status.py:674 → 678`                                                                                      | ok, **L**                                                                                                      |
| `GET /api/profiles` item shape                               | unverified | `hermes_cli/web_routers/profiles.py:760`                                                                                          | not called by the adapter                                                                                      |
| `GET /api/sessions`                                          | same       | `hermes_cli/web_routers/sessions.py:205`; row `persistence/conversation/sessions.py:151`                                          | ok, **L**; `limit` is capped at 100, so later pages of a long list come up short                               |
| `GET /api/sessions/search`                                   | same       | `hermes_cli/web_routers/sessions.py:314`, row `:385`                                                                              | ok, **L**; results carry no `pinned`                                                                           |
| `GET /api/sessions/{id}`                                     | same       | `hermes_cli/web_routers/sessions.py:613`; `persistence/conversation/sessions.py:151`                                              | partial: no `last_active`, so the start time is shown                                                          |
| `GET /api/sessions/{id}/messages`                            | same       | `hermes_cli/web_routers/sessions.py:803`; row `persistence/conversation/messages.py:827`                                          | **broken** for tool names and ids (problem 4). Latest 500 messages only                                        |
| `PATCH /api/sessions/{id}`                                   | same       | `hermes_cli/web_routers/sessions.py:996`; `hermes_cli/web_models.py:283`; `hermes_cli/web_server_sessions.py:269`                 | **broken** (problem 3)                                                                                         |
| `GET …/mutation-snapshot` (not in the contract)              | same       | `hermes_cli/web_routers/sessions.py:640`                                                                                          | needed for problem 3                                                                                           |
| `GET /api/chat/workspaces`                                   | same       | `hermes_cli/web_routers/chat_workspaces.py:72`                                                                                    | ok, **L**                                                                                                      |
| `GET /api/git/status`                                        | same       | `hermes_cli/web_routers/git.py:50`; `hermes_cli/web_git.py:216`, `:233`                                                           | **broken** per file (problem 5)                                                                                |
| `GET /api/git/worktrees`                                     | same       | `hermes_cli/web_routers/git.py:110`; `hermes_cli/web_git.py:609`                                                                  | not called by the adapter                                                                                      |
| `GET /api/fs/list`                                           | same       | `hermes_cli/web_routers/files.py:1148 → 1171`                                                                                     | ok, **L**                                                                                                      |
| `GET /api/fs/read-text`                                      | same       | `hermes_cli/web_routers/files.py:1171 → 1194`, missing file `:292 → 314`                                                                | ok. A project without `AGENTS.md` gets 404 and shows it as unavailable. Managed-path limits unverified         |
| `GET /api/analytics/usage`                                   | same       | `hermes_cli/web_routers/analytics.py:115`, `:109`; `agent/insights.py:323`; `persistence/sqlite/conversation/usage_analytics.py:154`                            | ok, **L**                                                                                                      |
| `GET /api/cron/jobs`                                         | same       | `hermes_cli/web_routers/cron.py:778`, list `:157`                                                                                 | ok, **L** (bare list; defaults to all profiles)                                                                |
| `GET /api/plugins/kanban/board`                              | same       | `plugins/kanban/dashboard/plugin_api.py:357`; mount `hermes_cli/web_server_dashboard.py:1083 → 1231`                              | ok from source unless the plugin is disabled; not tried live                                                   |
| Named profile must exist (not in the contract)               | changed    | RPC `tui_gateway/server.py:444`, `tui_gateway/rpc_dispatch.py:37`; REST `hermes_cli/web_server_cron.py:185 → 189`                 | **broken** with missing profiles (problem 1). 0.23.4 adds a 409 for profiles run elsewhere                     |

The contract's open question about `session_authority` and "canonical" handlers: the standalone
dashboard does not set it, so the ordinary handlers above apply. This is from source; the
`gateway.ready` frame was not observed.

## Session token plugin

- It exists in 0.23.3 and is identical to 0.23.4. It is a bundled backend plugin, loaded without
  being enabled (`hermes_cli/plugins_discovery.py:315`) unless disabled;
  `dashboard.session_token_auth.enabled` defaults to on (`hermes_cli/config_defaults.py:1040`).
- `HERMES_DASHBOARD_SESSION_TOKEN` is read from the process environment
  (`hermes_cli/web_server_session_token.py:16`). Unset means a random token each start. A blank value
  does not register the provider; under 32 characters only warns.
- **`file:<path>` works.** The file is read as UTF-8 and stripped. An unreadable or empty file stops
  the dashboard from starting at all, so basic sign-in goes too. The `hermes` user must be able to
  read it (`docker/s6-rc.d/dashboard/run:53`).
- **An `.env` file works.** `.env` in the Hermes home (`/opt/data/.env` in the container) is loaded
  before the dashboard reads the variable (`hermes_cli/main.py:550`,
  `hermes_cli/env_loader.py:748 → 818`), including a `file:` value. A non-empty container variable
  wins over `.env`. Restart after changing it.
- Your install: on the first read for this report `/api/status` listed only `basic`. A later read the
  same day listed `basic` and `session-token`, matching the handoff note that the token was set.
- The token grants access to the whole dashboard, which includes this host's files.

## Asking for `school` and `finance` when only `default` exists

The built-in setting and `.env.example` are `default,school,finance`
(`apps/core/src/sunny_os_core/config.py:49`). Your `.env` was not read.

- RPC calls answer `4064` "Profile 'school' does not exist." REST calls answer 404.
- `_refresh_project_index` raises on the second profile and never stores the index, so each pass of
  `_watch_loop` stops before `session.active_list` (`hermes/real.py:271`-`320`). Sessions and
  approvals from other clients are never picked up. The only trace is an info-level log line.
- The Projects page returns 502. The activity snapshot loses projects, latency, approvals and jobs.
  Usage and the all-profile chat list fail on the first missing profile.
- Requests for `default` alone still work, and `hermes-check` mostly uses only the first profile, so
  it can pass while the app is broken.
- Setting `SUNNY_OS_HERMES_PROFILES=default` avoids all of this.

## Repository state and limits of this check

- [Pull request 1](https://github.com/T3R4Bit/Sunny_OS/pull/1) (the port 9119 changes) is **open, not
  merged**. Its head is `9200227`; `main` is at `41e5c4d` and still lacks them.
- Live traffic from this check was `GET /api/status` only. No sign-in, change or model call.
- Not done: running either version, reading tokens or `.env` values, reviewing Hermes code beyond
  what these items touch. Adapter code, config and `docs/SPEC.md` are unchanged.
- Line numbers in `docs/hermes-contract.md` are for `v0.23.4` and some are off by a few lines or
  point nearby; use the table's.
