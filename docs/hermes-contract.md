# Hermes contract

Pinned: [NousResearch/hermes-agent](https://github.com/NousResearch/hermes-agent) tag `v1.0.0`,
commit `2e0157dd930767521e3f9ed1a7f61a7b59a0576d` (2026-12-08), recorded in code as `HERMES_TAG` in
`apps/core/src/sunny_os_core/hermes/base.py`.

Hermes has two wires on `/api/ws`, and core speaks both:

- **Dashboard wire.** The 0.23 standalone dashboard runs chats itself. Every section below up to
  "Gateway wire" describes it, with paths and line numbers at tag `v0.23.4`, commit
  `8fc0374447313e276f6b9a2764bfc750190c966a` (2026-11-23). On 2026-12-10 each of those calls was
  compared with `v1.0.0`: the parameter and event contracts core uses are unchanged there, with
  additions only. Hermes 1.0 still serves this wire when `dashboard.sessions: legacy` is set.
- **Gateway wire.** A gateway that owns sessions. In 1.0 this is the default for the dashboard too:
  it relays the socket to the gateway. See "Gateway wire (Hermes 1.0)" at the end.

Everything here was read from source. **Only the calls made by `hermes-check` have been exercised
against a running Hermes**, and that one is version 0.23.3; see "To verify against the live server".

## Authentication

| What                  | Shape                                                                                                                 | Source                                                 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Token source          | env `HERMES_DASHBOARD_SESSION_TOKEN` (literal or `file:<path>`); random per start if unset                            | `hermes_cli/web_server_session_token.py:16`            |
| Provider registration | Registers when the env var is set; Hermes warns under 32 chars. Disable switch `dashboard.session_token_auth.enabled` | `plugins/dashboard_auth/session_token/__init__.py:122` |
| REST                  | `Authorization: Bearer <token>`                                                                                       | `hermes_cli/dashboard_auth/middleware.py:265`          |
| WebSocket             | `GET /api/ws?token=<token>`                                                                                           | `hermes_cli/web_server_chat.py:311`                    |

The gate is on for any non-loopback bind (`hermes_cli/web_server_boundary.py`, `should_require_auth`),
which is the TrueNAS case. Core sends no `Origin` header, which the WebSocket origin check allows.
Basic-auth credentials are not used by core.

## WebSocket framing

Endpoint `/api/ws` (`hermes_cli/web_routers/chat_ws.py:650`), handled by `handle_ws`
(`tui_gateway/ws.py:439`). Newline-delimited JSON-RPC 2.0 in both directions.

| Frame          | Shape                                                                                                                                  | Source                              |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| Ready          | `{"jsonrpc":"2.0","method":"event","params":{"type":"gateway.ready","payload":{...}}}` sent after accept                               | `tui_gateway/ws.py:666`             |
| Result         | `{"jsonrpc":"2.0","id":<id>,"result":{...}}`                                                                                           | `tui_gateway/server.py:747`         |
| Error          | `{"jsonrpc":"2.0","id":<id>,"error":{...}}`                                                                                            | `tui_gateway/server.py:751`         |
| Event          | `{"jsonrpc":"2.0","method":"event","params":{"type","session_id","payload"?}}`                                                         | `tui_gateway/server.py:575`         |
| Server request | `{"jsonrpc":"2.0","id":"srq-<12 hex>","method":<kind>,"params":{"session_id",...}}`; answered with a result frame carrying the same id | `tui_gateway/server_requests.py:96` |
| Liveness       | request `gateway.ping`, answered on the read loop                                                                                      | `tui_gateway/ws.py:97`              |

## RPC methods used

Parameter models are strict: an unknown key is rejected (JSON-RPC `4000`).

| Method                      | Params core sends                                                      | Result fields core reads                                                                                           | Contract / handler                                                                                       |
| --------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `client.capabilities`       | `server_requests: true`                                                | none                                                                                                               | `tui_gateway/contracts/liveness.py:71`, advertise at `tui_gateway/server_requests.py:148`                |
| `gateway.ping`              | none                                                                   | any reply                                                                                                          | `tui_gateway/ws.py:97`                                                                                   |
| `projects.tree`             | `profile`, `preview_limit`                                             | `projects[]`: `id,label,path,isAuto,isNoProject,sessionCount,lastActive,totalTokens,totalCostUsd,repos[].groups[]` | `tui_gateway/contracts/projects_pets.py:296`, `methods_config.py:137`; node model `projects_pets.py:266` |
| `projects.project_sessions` | `profile`, `project_id`                                                | `project.repos[].groups[].sessions[]`                                                                              | `contracts/projects_pets.py:309`, `methods_config.py:152`                                                |
| `session.create`            | `profile`, `cwd`, `cwd_explicit`, `title`, `source`, `idempotency_key` | `session_id`, `stored_session_id`                                                                                  | `contracts/sessions.py:150`, `methods_session.py:381`                                                    |
| `session.resume`            | `session_id` (stored id), `profile`, `inline_images: false`            | `session_id` (runtime id), `messages[]`, `running`, `open_requests[]`                                              | `contracts/sessions.py:201`                                                                              |
| `session.activate`          | `session_id` (runtime id), `omit_messages`                             | live snapshot, `open_requests[]`                                                                                   | `contracts/sessions.py:214`, `methods_session.py:1054`                                                   |
| `session.active_list`       | `profile`                                                              | `sessions[]`: `id,session_key,title,status,model,source,started_at,last_active,message_count`                      | `contracts/sessions.py:291`, `methods_session.py:1040`                                                   |
| `session.interrupt`         | `session_id`                                                           | `status`                                                                                                           | `contracts/sessions.py:650`                                                                              |
| `session.workspace.move`    | `session_key`, `cwd`, `profile`                                        | `cwd`, `branch`                                                                                                    | `contracts/sessions.py:370`                                                                              |
| `prompt.submit`             | `session_id`, `text`                                                   | `status` (`streaming`/`queued`/`steered`/`redirected`)                                                             | `contracts/prompt_voice.py:83`, `methods_prompt.py:856`                                                  |
| `approval.respond`          | `session_id`, `request_id`, `choice`                                   | `resolved`                                                                                                         | `contracts/prompt_voice.py:347`, `methods_prompt.py:1369`                                                |
| `llm.oneshot`               | `instructions`, `input`, `max_tokens`, `temperature`                   | `text`                                                                                                             | `contracts/sessions.py:814`, `methods_session.py:1249`                                                   |

Session statuses: `idle`, `starting`, `waiting`, `working`, `streaming`, `resuming`
(`contracts/sessions.py`, `LiveSessionStatus`).

`session.activate` adds a viewer without displacing other subscribers
(`tui_gateway/session_lifecycle.py:961`), so core can watch sessions started from other clients.

**`llm.oneshot` carries no tools and no history** (checked for the mail reader, v0.23.4 source):
`agent/oneshot.py:80` sends only a system message with `instructions` and a user message with
`input` to `call_llm`, passing no `tools`. Installed plugins can observe such calls but their
return values are ignored (`agent/auxiliary_hooks.py:1`). The running server is 0.23.3.

## Server requests used

| Request    | Params                                                                                           | Answer                                            | Source                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `approval` | `session_id, request_id, command, description, choices[], tool_name, kind?, path?, host?, risk?` | `{"choice": "once"\|"session"\|"always"\|"deny"}` | params `contracts/server_requests.py:184`, result `:226`, registration `:234`, choices `:166` |

| `clarify`  | `session_id, questions[]` of `qid, question, choices[]?, multi_select`                           | `{"answers": {qid: text or null}, "outcome": "submitted"}`, or `{"outcome": "cancelled"}` | v0.23.3 `contracts/server_requests.py:36` to `:60`                                            |

Core shows each question as a card and replies once all of a request's questions are answered. While
the owner sleeps it declines them like the kinds below.

Other kinds (`sudo`, `secret`, vault prompts, desktop bridges) are answered with a
JSON-RPC `4404` ("not shown") error: Sunny OS v0 has no card for them. Hermes then waits for the
other attached clients, and settles the prompt only when every client that can answer has declined
(`tui_gateway/server_requests.py:131`, `:302`). Any other error code settles it at once.

## Unknown profiles

A profile that does not exist answers RPC error `4064` (`tui_gateway/server.py:444`,
`tui_gateway/rpc_dispatch.py:37`) or REST 404 (`hermes_cli/web_server_cron.py:189`), both with the
message `Profile '<name>' does not exist.` Core leaves such a profile out of the project list, chat
list, usage totals and session watch, and logs it once. Other requests naming it fail.

## Events used

All from `tui_gateway/contracts/events.py` unless noted.

| Event                | Payload fields core reads                                   | Line                               |
| -------------------- | ----------------------------------------------------------- | ---------------------------------- |
| `message.start`      | none                                                        | 150                                |
| `message.delta`      | `text` (null marks a segment boundary), `offset`, `segment` | 178                                |
| `message.complete`   | `text`, `status`, `usage`, `error`                          | 307                                |
| `tool.start`         | `tool_id, name, context, args`                              | 415                                |
| `tool.complete`      | `tool_id, name, duration_s, summary`                        | 435                                |
| `error`              | `message`                                                   | 120                                |
| `session.title`      | `title`                                                     | 366                                |
| `approval.cancelled` | `session_id, request_ids`                                   | 577                                |
| `request.cancel`     | `id, method, reason`                                        | `contracts/server_requests.py:426` |
| `sessions.changed`   | signal only                                                 | 864                                |
| `projects.changed`   | signal only                                                 | 866                                |
| `cron.changed`       | signal only                                                 | 863                                |

## REST endpoints used

| Endpoint                                                 | Fields read                                                                                                         | Source                                                                                             |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `GET /api/status`                                        | public liveness probe, used for latency                                                                             | `hermes_cli/web_routers/status.py:562`                                                             |
| `GET /api/system/stats`                                  | `hostname, cpu_percent, memory.percent, disk.percent, uptime_seconds`                                               | `status.py:678`                                                                                    |
| `GET /api/profiles`                                      | `profiles[]`                                                                                                        | `profiles.py:760`                                                                                  |
| `GET /api/sessions?profile=&limit=&offset=&order=recent` | `sessions[]` (`StoredSessionRow`, `contracts/common.py:111`), `total`                                               | `sessions.py:205`                                                                                  |
| `GET /api/sessions/search?q=&profile=`                   | `results[]`                                                                                                         | `sessions.py:314`                                                                                  |
| `GET /api/sessions/{id}?profile=` | one session row: `title, last_active, message_count, pinned, source` | `sessions.py:613` |
| `GET /api/sessions/{id}/messages?profile=`               | `session_id, messages[]` (`TranscriptMessage`, `contracts/common.py:168`)                                           | `sessions.py:803`                                                                                  |
| `GET /api/sessions/{id}/mutation-snapshot` | reads `exists`, `runtime_revision` | `sessions.py:640` (0.23.3 source) |
| `PATCH /api/sessions/{id}`                               | body `title`, `pinned`, `profile`, `request_id`, `expected_revision` | `sessions.py:996`, body `hermes_cli/web_models.py:283`                                             |
| `GET /api/chat/workspaces?profile=`                      | `projects[], repos[], default_cwd, home`                                                                            | `chat_workspaces.py:72`                                                                            |
| `GET /api/git/status?path=`                              | `branch, ahead, behind, changed, added, removed, files[]`                                                           | `git.py:50`, shape `hermes_cli/web_git.py:233`                                                     |
| `GET /api/git/worktrees?path=`                           | `worktrees[]`: `path, branch, isMain, detached, locked`                                                             | `git.py:110`, shape `web_git.py:609`                                                               |
| `GET /api/fs/list?path=`                                 | `entries[]`, `error`                                                                                                | `files.py:1171`                                                                                    |
| `GET /api/fs/read-text?path=`                            | `text`, `binary` (AGENTS.md preview)                                                                                | `files.py:1194`                                                                                    |
| `GET /api/analytics/usage?days=&profile=`                | `daily[]` (`day, input_tokens, output_tokens, estimated_cost, actual_cost, sessions, api_calls`), `tools`, `totals` | `analytics.py:115`; row shape `persistence/sqlite/conversation/usage_analytics.py:154`             |
| `GET /api/cron/jobs`                                     | job list (Observer orbit markers)                                                                                   | `cron.py:778`                                                                                      |
| `GET /api/plugins/kanban/board`                          | project board                                                                                                       | `plugins/kanban/dashboard/plugin_api.py:357`, mounted at `hermes_cli/web_server_dashboard.py:1409` |
| `GET /api/skills/content?name=&profile=` | `content`; 404 when there is no such skill | `skills.py:459` (`v1.0.0`), `:453` (0.23.3) |
| `POST /api/skills` | body `name`, `content`, `profile`; creates, 400 when refused | `skills.py:480` (`v1.0.0`), `:474` (0.23.3) |
| `PUT /api/skills/content` | body `name`, `content`, `profile`; replaces the whole file, 400 when refused | `skills.py:495` (`v1.0.0`), `:489` (0.23.3) |

All `web_routers` paths are under `hermes_cli/web_routers/`.

A skill needs `name` and `description` frontmatter, a name matching `^[a-z0-9][a-z0-9._-]*$` and a
description of at most 60 characters (`tools/skill_manager_tool.py:109`, `:169`;
`agent/skill_utils.py:846`, at 0.23.3). When Hermes is set to scan agent-made skills, the text is
scanned too and a blocked one answers 400. The two writes have not been tried on a live Hermes.

## MCP servers (read from source, not tried live)

Hermes calls core's `/mcp` as a client. The owner sets it in Hermes's `config.yaml`
([deploy/assistants.md](../deploy/assistants.md)); core sends nothing for it.

| Key | Meaning | Source |
| --- | --- | --- |
| `mcp_servers.<name>.url` | A Streamable HTTP server | `cli-config.yaml.example:1673`, `tools/mcp/transport.py:196` |
| `mcp_servers.<name>.headers` | Sent with every request | `tools/mcp/transport.py:196` |
| `${VAR}` in either | Taken from Hermes's environment. An unset one is refused before it is sent | `tools/mcp/transport.py:1292`, `:1335` |

In v0.23.3 the same code is in `tools/mcp_tool_transport.py:119` and `tools/mcp_tool_config.py:571`,
`:608`.

## To verify against the live server

These were not provable from the contract models alone. The real adapter parses them defensively and
shows the section as unavailable if the shape differs.

1. Item shapes of `/api/profiles`, `/api/fs/list`, `/api/cron/jobs`, `/api/sessions/search` results,
   analytics `tools`, and the kanban board payload.
2. If the TrueNAS app runs the dashboard inside the gateway, `gateway.ready` carries
   `session_authority: true` and some methods route through "canonical" handlers
   (`tui_gateway/contracts/canonical_sessions.py`). Parameter acceptance there is untested.
3. Whether the differences between the installed version and the pinned tag matter for the calls
   not yet exercised. The installed version is 0.23.3.

`uv run core hermes-check` calls read-only endpoints against the configured server and prints
which ones answer with the expected keys.

On 2026-11-28 these passed against 0.23.3, signed in with the session token: `/api/status`,
`/api/system/stats`, the `projects.tree` RPC, `/api/sessions`, `/api/sessions/search`,
`/api/chat/workspaces`, `/api/fs/list`, `/api/analytics/usage` and `/api/cron/jobs`. Everything else
in this file is still unexercised.

On 2026-12-08 each `/api/cron/jobs` item on the live 0.23.3 server carried `id`, `name`,
`next_run_at`, `last_run_at` and `last_status`, with `error` for a failed run. Core reads these to
announce finished jobs.

Sunny OS also calls the `session.title` method (`session_id`, `title`) to name a chat that has no
stored row yet (`tui_gateway/methods_session.py:1118` in 0.23.3 source; not tried live).

## Subagents (read from v0.23.3 source, not tried live)

| Method | Parameters | Used from the result |
| --- | --- | --- |
| `delegation.status` | none | `active[]`, `paused`, `max_concurrent_children`, `max_spawn_depth` |
| `delegation.pause` | `paused` | `paused` |
| `subagent.list` | `session_id` (live) | `subagents[]` with `accepting_steer`, `last_tool` |
| `subagent.tail` | `session_id`, `subagent_id` | `available`, `text`, `truncated` |
| `subagent.interrupt` | `session_id`, `subagent_id` | `found` |
| `subagent.steer` | `session_id`, `subagent_id`, `text` | `status`: `queued` or `rejected` |

Sources: `tui_gateway/methods_subagents.py`, `tui_gateway/methods_session.py`. Controls require the
connection to be attached to the owning session.

## Linked chats (read from v0.23.3 source, not tried live)

`session.create` takes `parent_session_id`. On the first prompt Hermes stores the parent and marks
the row `_branched_from` (`tui_gateway/session_workdir.py`), which keeps it in the chat list;
other child rows are hidden. No history is copied unless `messages` is sent.

## Gateway wire (Hermes 1.0)

Read from `v1.0.0` source on 2026-12-10; tried only against a local stand-in. All paths are at that
tag.

### Which wire a connection reached

| What | Shape | Source |
| --- | --- | --- |
| Detection | `gateway.ready` payload carries `session_authority: true` on a gateway that owns sessions; core switches to this wire for that connection | `tui_gateway/ws.py:886` |
| The 1.0 dashboard relays | `dashboard.sessions` unset means `gateway`: the standalone dashboard pipes each `/api/ws` socket to the gateway of the same home (`gateway run` in the Docker image). `legacy` keeps the dashboard wire | `hermes_cli/web_routers/chat_ws.py:673`, `hermes_cli/web_server_session_relay.py:41`, `docker/s6-rc.d/dashboard/run:56` |
| Relay rewrites | Old request shapes are rewritten (`session.activate` becomes `session.resume`, `idempotency_key` becomes `request_id`, a `submission_id` is minted), and a socket that sent one gets approvals as old server requests. Core sends the gateway's own shapes, so the relay passes its frames through unchanged | `hermes_cli/web_server_session_relay.py:323`, `hermes_cli/web_server_session_relay_prompts.py:49` |
| Auth | Unchanged: the deployment session token works alone as bearer or `?token=` | `hermes_cli/webapp_sign_in.py:131` |

### Dispatch rules

- Parameters are a closed set. An unknown key, a missing one, or a wrong value for a method the
  dashboard also has answers `4001` with `data.reason: "invalid_params"` and `data.fields`
  (`gateway/session_controls.py:406`, `tui_gateway/contracts/registry.py:154`).
- A refusal's error is `{"code": 4001, "message": <reason>, "data": {"reason", "field"?, "detail"?,
  "revision"?, "execution_generation"?}}` (`gateway/session_controls.py:26`). Core reads
  `data.reason`.
- `profile` naming the gateway's own home is dropped before the check for the session verbs
  (`gateway/session_controls.py:394`).
- A method the gateway does not serve answers `-32601`, then falls back to the dashboard handler
  unless it is a `session.*`, `prompt.*` or `message.*` verb outside a short list, or a
  process-wide one (`tui_gateway/ws.py:442`, `tui_gateway/ws_legacy_fallback.py:33`, `:46`).

### Methods

| Method | Params core sends | Result fields core reads | Source |
| --- | --- | --- | --- |
| `client.capabilities` | `server_requests: true` | none | dashboard handler by fallback |
| `session.active_list` | none | `sessions[]`: `id` (= `session_key`, the session id), `title`, `status` (`idle`, `starting`, `working`, `waiting`) | `gateway/session_active_list.py:27` |
| `session.resume` | `session_id`, `omit_messages: true`, `profile` when core knows it | `session_id`, `revision`, `execution_generation`, `running`, `prompts[]` | params `tui_gateway/contracts/canonical_sessions.py:63`, result `:153`, handler `gateway/session_controls.py:725`, reply `:822` |
| `session.create` | `profile`, `cwd`, `cwd_explicit`, `source: "gui"`, `request_id` | `session_id`, `stored_session_id`, `revision` | params `canonical_sessions.py:22`, handler `gateway/session_controls.py:556` |
| `prompt.submit` | `session_id`, `text`, `submission_id` | `status` (`queued`, `started`, `unknown`, `terminal`) | params `canonical_sessions.py:253`, receipt `tui_gateway/contracts/canonical.py:33` |
| `session.interrupt` | `session_id`, `execution_generation` | none; `stale_generation` means the turn already ended | params `canonical_sessions.py:312`, handler `gateway/session_controls.py:1081` |
| `session.mutate` | `session_id`, `request_id`, `operation`, `payload`, `expected_revision`, `expected_generation` (model, workspace) | `confirm_required`, `confirm`, `confirm_message`, `note` | params `tui_gateway/contracts/canonical.py:86`, handler `gateway/session_controls.py:1007` |
| `approval.respond` | `session_id`, `execution_generation`, `prompt_id`, `choice` | `status` | `gateway/session_controls.py:1115` |
| `clarify.respond` | `session_id`, `execution_generation`, `prompt_id`, `answer: ""` | none | params `tui_gateway/contracts/canonical.py:443`, handler `gateway/session_controls.py:1121` |
| `projects.tree`, `projects.project_sessions`, `delegation.status` | as on the dashboard wire | as on the dashboard wire | dashboard handlers by fallback |
| `subagent.list`, `subagent.tail`, `subagent.interrupt`, `subagent.steer` | as on the dashboard wire | as on the dashboard wire | `gateway/session_ancillary.py:39` |
| `delegation.pause` | `paused` | `paused` | `gateway/session_tui_ops.py:176` |
| `llm.oneshot` | as on the dashboard wire | `text` | fields `gateway/session_llm_oneshot.py:27` |

`session.mutate` payloads core uses:

| Operation | Payload | Source |
| --- | --- | --- |
| `rename` | `{title}` | `persistence/authority/runtime.py:263` |
| `workspace` | `{cwd}`; refused `session_busy` mid-turn | `persistence/authority/runtime.py:378` |
| `model` | `{model, provider, confirm?}`. A guarded target answers `confirm_required: true` with a one-time `confirm` token and `confirm_message`; sending the token back applies it | `persistence/authority/runtime.py:354`, `gateway/session_mutation_model.py:349`, `:385` |

A `revision_conflict` or `stale_generation` refusal carries the current `revision` and
`execution_generation` in `data`; core retries once with them (`gateway/session_controls.py:1017`).

Not served on this wire, so core uses the replacement: `session.activate` (`session.resume`),
`session.title` and `session.workspace.move` (`session.mutate`), `config.set` with key `model`
(refused `use_session_mutation_model`; `session.mutate`, `gateway/session_busy_controls.py:31`).
`session.create` takes no `parent_session_id`, so split chats are linked by core alone.

### Creation and titles

- A `session.create` with a `title` first looks for a chat already holding that title and reopens it
  (`gateway/session_controls.py:581`, `gateway/session_local_title.py:12`). Core creates without a
  title, then renames.
- `tool`, `oneshot` and `kanban` sources are hidden from listings
  (`persistence/conversation/sessions.py:131`); core creates as `gui`.

### Approvals and clarifying questions

| Event | Payload fields core reads | Source |
| --- | --- | --- |
| `approval.request` | `prompt_id`, `execution_generation`, `command`, `description`, `choices` | `gateway/session_pending_controls.py:39` |
| `approval.settled` | `prompt_id` | `gateway/session_pending_controls.py:73` |
| `clarify.request` | `prompt_id`, `execution_generation`, `question`, `choices`, `multi_select` | `gateway/session_pending_controls.py:41`, `:52` |

Approvals open when core attaches are in the `session.resume` reply's `prompts[]` (kind `approval`),
not in `open_requests`. A settled event reaches every viewer, so core does not re-read sessions
for cards on this wire. A session whose `session.resume` is refused with a reason (for example
`permission_denied`) is skipped for the rest of the connection.

Core shows each `clarify.request` event, and each kind `clarify` entry in a `session.resume` reply's
`prompts[]`, as a card in its chat. Several picks are sent as a JSON list of their labels
(`approval/clarify_gateway.py:212`). `clarify.settled` (`prompt_id`) takes the card away
(`gateway/session_pending_controls.py:73`). While the owner sleeps, and when they leave it to Sunny,
core answers with an empty `answer`, which the gateway reads as a skip (`gateway/session_pending_controls.py:102`). Left
unanswered, the turn would wait out the clarify timeout, 90 s by default
(`approval/clarify_gateway.py:294`). Core submits without `clarify_batch`, so a turn asks one
question per event (`tui_gateway/contracts/canonical_sessions.py:281`). On the dashboard wire the
same question arrives as a `clarify` server request ("Server requests used").

Other server requests (`sudo`, `secret`, vault) still arrive as requests and are declined `4404`.

### REST

Every endpoint in "REST endpoints used" exists in `v1.0.0` with the fields core reads. List replies
gain an `ETag` (a `304` only when `If-None-Match` is sent, which core does not do). `PATCH
/api/sessions/{id}` is forwarded to the gateway that owns the chat
(`hermes_cli/web_server_sessions.py:181`).
