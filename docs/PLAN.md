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

Built 2026-12-18: replies read aloud a sentence at a time while they are written, a voice mixed from
two, and dictation. Tried with the real Kokoro on a PC. The servers are not installed on the NAS yet
([deploy/speech.md](../deploy/speech.md)).

- Speech: Kokoro-FastAPI, CPU image, as a TrueNAS custom app with an OpenAI-compatible speech
  endpoint. Its version is pinned, so a mixed voice does not drift.
- Transcription: faster-whisper, in Speaches.
- Later, if the NAS proves slow: run the voice on the PC's graphics card, or fine-tune Piper on
  Sunny's voice.
- Later: talking hands free, with the end of your sentence heard instead of a press.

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

## Requests, 2026-12-18

The owner's list, in their words, with what the repo has today. The last column is what is still to
be decided or done. Nothing in it is built unless it says so.

| # | Request | Today | Still open |
| --- | --- | --- | --- |
| 1 | "sunny os public repo" | The repository has been public since 2026-12-12. It has no licence, description or published release, and the core image still refuses anonymous pulls (403, checked 2026-12-18). The docs name the owner's tailnet, one tailnet address and host names | Answered below |
| 2 | "Integrate a notion like workspace with sync across all devices through one software + desktop app for notes it can read and write + planning for events and todos + projects" | Separate To-dos, Projects and calendar views. Core writes debriefs, health checks and a copy of Hermes's notes to the vault folder. No page reads or edits a note. The calendar is read only (iCal) | Markdown files or a database; where events are written; how it works offline; which features come first |
| 3 | "a claude MCP" | None. Core has no MCP server | Which Claude apps connect: those on the owner's own machines can use the tailnet, but claude.ai on the web and phone needs a public address, which the security plan rules out |
| 4 | "auto updates" | Built in [pull request 34](https://github.com/T3R4Bit/Sunny_OS/pull/34), merged 2026-12-18. The server script has never run on the real NAS | Make the core image public, install the script once |
| 5 | "phone text and calls through sri" (read as Siri) | An iPhone key can only send sleep and alarm signals | Whether Siri talks to Sunny, or Sunny texts and calls the owner, or Sunny texts and calls other people |
| 6 | "make a watchdog / research when an ai turns" | The sentence stops there. Nearest things: the weekly check, night research, and the plan's revert watchdog | What the AI turns, and what the watchdog does then |
| 7 | "give sunny a voice" | Built 2026-12-18: Sunny reads replies, debriefs and answers aloud. No speech server is installed ([deploy/speech.md](../deploy/speech.md)) | Install the servers, then pick the voice in Settings |
| 8 | "If sunny does not know how to do something or know what im asking it figures it out first then asks for clarification" | The opposite in two places. Ask stops at "Not connected" when Sunny OS's docs do not cover a question, and core skips every clarifying question Hermes asks (`_skip_clarify` in `hermes/real.py`) | Show those questions and let the owner answer; give Sunny the rule "look first, then ask one question" |
| 9 | "Sunny needs a better way to index mail" | Mail is a sample mailbox. Nothing is indexed or searchable | Which account; which model may read it (decided 2026-12-08: a local one only, and none is running) |

The owner's answers, the same day:

| # | Answer |
| --- | --- |
| 1 | Others should be able to use it: MIT licence, a README for strangers, example host names. [SPEC.md](SPEC.md) is never edited, so it and the old commits keep the real names |
| 2 | In Sunny OS, as markdown files. Events go to both Google Calendar and Sunny OS for now; the aim is to move fully to Sunny's own calendar |
| 3 | The owner's computers, the phone and claude.ai. This is the one exception to "no public ports": a separate, sign-in protected address that serves the MCP and nothing else |
| 4 | Merge pull requests 33, 34 and 35 (done 2026-12-18) |
| 5 | All but contacting other people: the owner talks to Sunny through Siri, Sunny texts the owner, Sunny calls the owner |
| 6 | All three readings: an agent that turns bad (off task, looping, overspending, tricked), one that turns off (Hermes, a model or a job stops answering), and a new model or tool that turns up and may be worth switching to |
| 9 | A local model only may read mail, as decided before. The searchable index needs no model, so it comes first |

Added later the same day:

| # | Request | What it means here |
| --- | --- | --- |
| 10 | "for the notion page I would like it to be as close to a clone as possiable for all of the single player stuff I dont need any team tools or integrations yet" | Notion's blocks, databases and their views, page looks, templates and shortcuts. Left out: sharing, comments between people, guests, teamspaces and connections to other services |
| 11 | "It should also be a module sunny interacts with so in case the ai model for whatever reason does go down I can stull make notes" | The workspace never calls a model. Core stores pages itself, and Sunny reaches them from outside through the MCP server, like any other assistant |
| 12 | "I would also like to see sunnys edits live like how claude does when making a a doc" | An open page shows an assistant's edit as it is written, with its name at the cursor |
| 13 | "I need you to also look into qol things people dont look into when making a program" | Research what people miss or complain about in programs like this, list it, and build what fits |

Asked for that evening:

| # | Request | State |
| --- | --- | --- |
| 14 | "import all my data into notion", read as: bring the owner's Notion into this workspace, as request 2 decided where it lives | Built: Import, under the page tree. Not yet tried on the owner's real export |
| 15 | "combine shoping calendar to do and projects int o one side tab to create a notion like workspace" | Built: they are in the Workspace tab, above the page tree |
| 16 | "make sure all the features got built out" | See "What is built", below |

### What is built

Checked against the code and its tests on 2026-12-18.

| # | Request | Built | Missing |
| --- | --- | --- | --- |
| 1 | Public repository | Licence, README, example names | The image is still private (owner) |
| 2 | Workspace on every device | Pages, sync, offline, projects, to-dos, own calendar | Google Calendar in both directions |
| 3 | Claude MCP | The server and its keys | Connecting Sunny and the Claude apps (owner) |
| 4 | Auto updates | Server script and desktop updater | Installing the script on the NAS (owner) |
| 5 | Siri, texts and calls | Nothing | All of it |
| 6 | Watchdog | Nothing | All of it |
| 7 | Sunny's voice | Replies aloud, dictation, choice of voice | The speech server on the NAS (owner); hands-free talking |
| 8 | Looks first, then asks | Questions as cards in Chats | The skill in Hermes (owner) |
| 9 | Mail index | A sample mailbox | The index; which mailbox (owner) |
| 10 | Close to Notion | Blocks, looks, databases with formulas, rollups and timelines, templates, columns, synced sections, embeds, equations, buttons, comments | Editing a synced section from its copy, forms, charts |
| 11 | Works without a model | Yes | |
| 12 | Edits shown live | Yes | |
| 13 | Small things | The table below | |

Small things people miss in programs like this, from reviews and design writing read on
2026-12-18 ([G2](https://www.g2.com/products/notion/reviews),
[NN/g on scroll position](https://www.nngroup.com/articles/saving-scroll-position/),
[LogRocket on invisible features](https://blog.logrocket.com/product-management/invisible-product-features/),
[Android Authority on Notion offline](https://www.androidauthority.com/notion-offline-mode-vs-obsidian-3590238)),
and from using this one:

| What | State |
| --- | --- |
| Saves by itself, and text survives a crash, a refresh or no connection | Built |
| Two devices never overwrite each other | Built |
| Deleting is a trash with restore; every page has versions | Built |
| Renaming a page fixes every link to it, and other open devices follow | Built |
| Offline reading of pages opened before, without marking them one by one | Built |
| Undo in the notice itself after moving to trash, moving a page or ticking a to-do | Built |
| A page opens where you left it, scroll position included | Built |
| Pasting: a web page becomes clean markdown, a link over selected text makes a link | Built |
| Quick capture from anywhere with one key, into an inbox page | Built: press C. What was typed survives closing the box |
| Typed dates such as "friday 3pm" understood in events and to-dos | Built in quick add |
| Find and replace inside a page; word count and reading time | Built |
| Copy a link to a page or a heading | Built |
| Everything exports as plain files in one click | Built, on the web |
| Fast with thousands of pages | Measured with 5,000: a page opens in 5 ms and saves in 9 ms, search takes 9 ms, the first read of the vault 5 s in the background |
| Notices never cover the button you are reaching for | Built |
| Accidental edits: a page can be locked | Built |

The rest of request 10 (formulas and rollups, equations, side-by-side columns, synced sections, embeds,
timeline views, buttons and comments) was built on 2026-12-18 as well.

Order of work:

1. The workspace: pages, search, history and sync, then Sunny's own calendar (request 2). Built
   2026-12-18.
2. The MCP server, for the tailnet and the Claude apps, with edits shown live (requests 3, 11
   and 12). Built 2026-12-18. Then Notion's blocks, looks and databases (request 10) and the small
   things above (request 13), built the same day.
3. Clarifying questions in Chats (request 8). Built 2026-12-18. Sunny's half is the skill in
   [deploy/hermes/figure-it-out](../deploy/hermes/figure-it-out/SKILL.md), not installed yet.
4. Voice replies (request 7). Built 2026-12-18. Then Siri (request 5). Ringing the phone needs a paid
   number or a $99 a year Apple developer account, which is the owner's to choose.
5. The watchdog (request 6).
6. The mail index (request 9). It needs the owner's mailbox and a read-only way into it.
7. Google Calendar in both directions (request 2). It needs a Google sign-in the owner sets up.

Earlier decisions that bear on request 2, from the workspace inventory in the owner's private `Sunny`
repository (2026-10-27): markdown files are the source of truth and SQLite is only an index that can
be rebuilt; top-level folders include projects and notes; each project has a `__m.md` memory file
and each folder a `__d.md` contents file. Ticked to keep: a sidebar page tree, pages nested to any
depth, drag and drop to reorder and move, a home page with recent pages, events and tasks, and
breadcrumbs. The other features there are not sorted yet.

## Open questions

| Question | Current guess |
| --- | --- |
| Where does the alarms tab live: a Hermes client board or Sunny OS? | Sunny OS (see the first table). The whiteboard's placeholder says the Hermes client board |
| Which channel gets which alert? | ntfy for alarms, Discord for alerts. This differs from the tiers above, so settle both together |
