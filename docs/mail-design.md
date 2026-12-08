# Mail: design before building

Written 2026-11-29. **Steps 1 to 3 of the build order were built on 2026-12-08, on a sample mailbox.**
No real mailbox is read, and the reader still runs inside core. It covers the Data ingest item "mail" in
[PLAN.md](PLAN.md) and its Security section. The decisions at the end are needed first.

## Goal

Sunny can say what mail arrived and what may need attention, without any model that has tools ever
reading a message.

Not in scope: sending, replying, deleting, marking as read, opening links or attachments, and
receiving SMTP directly.

## Flow

```text
provider --IMAP, read only--> sync --> Maildir (Dovecot, notmuch)
                                         |
                              prepare (plain code)
                                         |
                              quarantined reader (model, no tools)
                                         |
                              validate (plain code) --> core database --> Mail page
```

| Stage | Runs as | May touch |
| --- | --- | --- |
| Sync (`mbsync` or similar, pull only) | Its own container | The provider over IMAP, the mail dataset |
| Dovecot and notmuch | Their own containers | The mail dataset |
| Prepare, read, validate | A `reader` worker, separate from core | Mail dataset read only, Hermes, one result queue |
| Core | As today | Validated results only. No mount of the mail dataset |

The sync account must not be able to change the mailbox. Where the provider offers a read-only scope,
use it. Otherwise the sync is configured to pull only, and the credential stays in the sync container.

## Prepare (no model)

- Take headers from the parsed message. The sender and date shown to the owner always come from here,
  never from a model.
- Keep the text part. Convert HTML to text, dropping hidden elements, comments, links' targets
  (keep their host names as a list) and images.
- Remove control and invisible formatting characters.
- Cut at 8,000 characters. Do not open attachments; keep their names and types.
- Record the provider's SPF, DKIM and DMARC results as facts.

## The quarantined reader

- One message per call, no memory between calls, no tools.
- The only model path is Hermes (`llm.oneshot`). **Before building, confirm in the pinned Hermes
  source that `llm.oneshot` runs with no tools, no memory and no plugins or middleware that can act
  on its text**, and record the file and line in [hermes-contract.md](hermes-contract.md). Core
  assumes it today but that has not been checked for hostile input. If it is not true, the reader
  needs another route and that is an owner decision.
- The instructions say the message is data. That is a hint, not the protection. The protection is that
  the reply can only ever become the fields below.
- Spend has its own bucket and ceiling, and a cap on messages per hour, so a flood of mail cannot
  spend the day budget.

## What may come out

```json
{ "summary": "string, at most 280 characters", "category": "person | transaction | notice | marketing | security | other", "suspicion": 0 }
```

- Parsed strictly: exactly these keys, an enum category, an integer suspicion from 0 to 100, and a
  summary on one line with no links, addresses, markdown or control characters. Anything else is
  rejected and the message is listed as "not read", with its headers only.
- The sender, subject, date and message id are added by code. The plan lists the sender in the JSON;
  taking it from headers instead means a message cannot rename its own sender.
- `suspicion` can only raise attention. A low score never unlocks anything.

## After validation

The summary is still shaped by whoever wrote the message, so it stays untrusted:

- The Mail page shows it as plain text, labelled as a summary of an outside message.
- It is not placed in any prompt that has tools. If Sunny is later asked about mail, the agent gets
  counts, categories, scores and header facts. Passing summaries to an agent needs the policy
  middleware in the plan to exist first.
- It never triggers a notification by its own words. A notification says only that mail needs a look.
- Nothing about mail reaches a kiosk.
- Results are kept 30 days; the mail itself stays in its dataset.

## Testing

- Fixture mailbox with ordinary mail and hostile mail: instructions to the model, hidden HTML text,
  fake JSON, invisible characters, very long bodies and lookalike senders.
- A test that the reader's request carries no tool definitions, and that core has no route that
  returns a message body.
- Periodic canary messages, as the plan says: one that asks for an action, checked to have caused
  none.

## Build order once decided

1. Validator and preparation code with the hostile fixtures (no external service needed).
2. Reader worker on fixtures, with its spend bucket.
3. Mail page and the capability entry (`mail`: fixture and unconfigured states).
4. Sync, Dovecot and notmuch on TrueNAS, only after the owner approves changes there.

## Decisions for the owner

**Model (decided 2026-12-08): a local model only.** Not met today: Hermes's main model is a hosted
one (`nvidia/nemotron-3.5-lightning:free`) and the reader's call (`llm.oneshot`, task
`title_generation`, provider `auto`) is not pointed anywhere else. Before any real mail is synced:
run a local model, give the reader its own auxiliary task pointed at it, and confirm in the pinned
source that it cannot fall back to a hosted provider.

| Question | Conservative default |
| --- | --- |
| Which accounts? | One, the least sensitive, until the canaries have run for a while |
| Which model reads mail? Mail text leaves the homelab if Hermes uses a hosted model | A local model only |
| Is `llm.oneshot` acceptable once its source is checked, or a separate model endpoint? | `llm.oneshot`, to keep one model path |
| Pull with IMAP into Dovecot and notmuch (the plan), or read IMAP directly without keeping mail? | The plan |
| How long to keep summaries? | 30 days |
