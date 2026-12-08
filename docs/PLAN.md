# Plan after v0

Recorded 2026-11-28 from a planning session's handoff notes. Build map:
[whiteboard](https://claude.ai/artifact/KHG1iCmZ3DDVcaYouP48nY) (private).

This adds scope beyond [SPEC.md](SPEC.md), which covers v0 and stays unedited. Nothing here is built
unless it says so. Current state: [HANDOFF.md](HANDOFF.md).

## Fitting the plan to this repo

These are proposals from comparing the notes with the repo. The owner has not confirmed them one by
one.

| Topic | In the repo today | Proposal |
| --- | --- | --- |
| Custom Hermes client board | Sunny OS is a custom front end for Hermes | Treat them as one app |
| Alarms and reminders tab | No such page | Put it in Sunny OS |
| Claude escalation | All model calls go through Hermes | Run `claude -p` from a `sunny-pack` plugin or skill, not from core |
| Quarantined reader | Core's `llm.oneshot` calls have no tools | Start from these; the strict JSON validation is not designed |
| STT and TTS | The spec leaves voice capture out of v0; `adapters/voice.py` exists | Treat as post-v0 scope |
| Garmin daily check | The spec has a `garminconnect` source pulled twice daily; it needs credentials | Build the check on it |
| Notifications | No ntfy, Discord or Home Assistant push found in core | New work, part of Foundation |

## Hermes: no hard fork

- Run pinned upstream Hermes plus a separate `sunny-pack` repo holding plugins, skills, `SOUL.md`
  and config.
- Patch the core only where a plugin cannot reach, and keep those patches as a small rebased branch.
- A weekly job reads Hermes release notes, scores each change against `sunny-pack` and proposes
  integrations. It never auto-merges.
- Extension points to use: `SOUL.md`; `USER.md` and `MEMORY.md`; memory provider plugins (Honcho,
  Mem0, Hindsight); skills and Curator; middleware plugins (LLM and tool calls); cron, including
  script-only jobs; persistent goals; MCP; Docker sandbox network isolation; the egress
  credential-injection proxy; Managed Scope; checkpoints and rollback.

These names come from the planning notes. Check each against the pinned Hermes source and record
what core depends on in [hermes-contract.md](hermes-contract.md).

## Build order

1. **Foundation** (all built on 2026-11-29, on fixtures only; speech has no microphone capture):
   capability registry (what is connected, key expiry), notify channel, local STT and TTS, network
   map.
2. **Core assistant** (built on 2026-11-29, on fixtures only; the wizard takes text, not voice):
   open-ended Q&A fallback (an honest "not connected", grounded in Sunny's own
   docs); alarms and reminders tab with natural-language times; Project Wizard (3 questions produce
   a real folder, by voice or message).
3. **Data ingest** (the Garmin check is built; mail is only designed, in
   [mail-design.md](mail-design.md)): mail (pull over IMAP into Dovecot and notmuch; do not receive
   SMTP directly); Garmin daily check (the unofficial `garminconnect` library or the Home Assistant HACS
   integration).
4. **Later:** weekly health check (built on 2026-11-30; Sunday 04:00: logs, errors, unfulfilled
   requests, API-key expiry, vault health); Spotify voice control through Home Assistant (needs Premium); photo-to-calorie
   tracker (needs the GPU server).

## Notifications and phone

- Home Assistant Companion app: critical alerts that bypass silent and Do Not Disturb, plus
  actionable notifications with Approve and Reject buttons.
- Tiers: Discord for information, ntfy for important, Home Assistant critical to wake the owner.
- A real iOS call screen is deferred. It needs a CallKit VoIP push (Apple developer account, $99 a
  year) or a paid number (Twilio or Telnyx).
- The spec's rule still applies to core: no notifications while SLEEPING, and alerts queue. The owner's
  own alarms are the one exception for now (see DECISIONS); the Home Assistant wake tier is not
  built.

## Home Assistant integrations

Companion app (presence, battery, Focus mode), HA MCP Server (expose only the entities Sunny needs),
Spotify, Assist voice pipeline (Wyoming with Whisper and Kokoro or Piper), TrueNAS, Tailscale,
System Monitor, Uptime Kuma, Garmin Connect (HACS).

## Voice

- Speech: Kokoro-FastAPI, CPU image, as a TrueNAS custom app with an OpenAI-compatible speech
  endpoint.
- Use the int8 ONNX model, set threads to the physical core count, stream sentence by sentence and
  cache common phrases.
- Make an original voice by blending Kokoro voice style vectors, and save the blend as a fixed
  vector file so it does not drift. Piper can optionally be fine-tuned on that voice later for lower
  latency.
- Transcription: faster-whisper.

## Security

- **Quarantined reader:** a model with no tools reads mail, web pages and documents and returns
  strict JSON (sender, summary, category, suspicion score). The main agent never sees raw untrusted
  text.
- **Policy middleware** on every tool call: per-context allowlists, approval for outbound or
  destructive actions (send, delete, shell, money) and rate limits.
- **Network:** everything on Tailscale with no public ports. Tailscale ACLs keep Sunny's containers
  away from the TrueNAS admin UI and SSH. The sandbox has allowlisted egress only.
- **Secrets:** Vaultwarden as the source, the egress credential-injection proxy and scoped tokens (a
  limited Home Assistant user, read-only database users).
- **Containers:** non-root apps, read-only mounts where possible, a separate dataset per app.
- **Gateway:** accept commands only from the owner's account IDs.
- **Audit:** an append-only tool-call log on a dataset Sunny cannot write. Periodic canary injection
  emails.

## Safe self-modification

- Sunny edits only the `sunny-pack` repo, and only on a branch.
- Pipeline: branch, then a staging app (tests and evals), then a Home Assistant actionable
  notification, then the owner taps Approve, then promotion.
- Rollback: a ZFS snapshot and a Hermes checkpoint before every promotion. A watchdog reverts if
  health checks fail within about 15 minutes.
- Immutable core: policy middleware, secrets, network rules and audit logging are pinned with
  Managed Scope and mounted read-only. Sunny cannot edit its own permissions, guardrails or logs.
- A kill switch outside Sunny's reach: a Home Assistant button or a Tailscale ACL toggle.

## Personality, memory and proactivity

- `SOUL.md`: tone, dry humor, what it notices and what it never does.
- Memory layers: working (the conversation), episodic (a timestamped log), semantic (facts in the
  Obsidian vault) and a nightly reflection job that turns episodes into facts, with provenance and
  decay.
- Proactivity: signals (Garmin, calendar, mail, system health, stale projects) are scored against a
  goals file. A budget of about 3 unprompted messages a day, quiet hours, a cooldown per topic,
  thumbs-up and thumbs-down feedback, and follow-ups on open loops.

## Live systems awareness

- Intended state: one vault note per host and per service.
- Actual state: a script-only cron job every 10 minutes reads the TrueNAS API, Tailscale API, Docker
  stats and Uptime Kuma, then writes status into each note's frontmatter.
- Drift alerts compare intended with actual.
- Sunny reads it through one MCP tool, `get_system_state`.

## Escalating to Claude

Local model first. Hard tasks go to `claude -p` (headless Claude Code, signed in with the owner's
Claude plan). Personal use only.

## Review pipeline

- Interface: Playwright screenshots and Lighthouse, then Claude critiques them against `DESIGN.md`,
  which is not in this repo.
- Security: Semgrep, Trivy, gitleaks and OWASP ZAP, then Claude triages and writes fixes. Include a
  prompt-injection threat model, since mail is untrusted input.
- A separate reviewer session that did not write the code does the review. It becomes part of the
  weekly health check.

## Backlog

- Give the TrueNAS app an icon. It is installed from YAML, so it shows the default one, and how to
  set another is not worked out yet.

## Open questions

| Question | Current guess |
| --- | --- |
| Where does the alarms tab live: a Hermes client board or Sunny OS? | Sunny OS (see the first table). The whiteboard's placeholder says the Hermes client board |
| Which channel gets which alert? | ntfy for alarms, Discord for alerts. This differs from the tiers above, so settle both together |
