# Sunny OS guide

What Sunny OS does today and how to connect it. Sunny answers questions from this page and the
other documents in the repository, so keep it true.

## What Sunny OS is

Sunny OS is a personal command center for Sunny, an assistant that runs on Hermes Agent. It is for
one user on a homelab. Nothing is exposed publicly: only the tailnet and the same machine can reach
core.

## Pages

| Page | What it does |
| --- | --- |
| Dashboard | Widgets for sleep, readiness, weather, events, tasks, agents, approvals, money and system load. Press E to edit the layout |
| Debrief | Morning and night debriefs, check-ins and the brain dump |
| Workspace | One tab for your own things: notes and projects as pages inside pages, with search, links, versions and a trash, and the four below. See "Workspace and notes" |
| Calendar (in Workspace) | Sunny's own events by week, month or list, with linked calendars and due to-dos beside them |
| To-dos (in Workspace) | Add, edit and finish to-dos, or let the brain dump find them in free text |
| Shopping (in Workspace) | A shared shopping list: add several items at once, tick what you got |
| Projects (in Workspace) | Your projects, and below them the code projects of Hermes with their chats, board and git state |
| Mail | Short summaries of outside messages, with suspicious ones marked. Only a sample mailbox so far: reading a real one is not built |
| Observer | A live picture of agent activity |
| Ask | Questions about Sunny OS |
| Network | Your devices and their logins, a drawing of them and what core talks to, and how busy each reporting machine is |
| Alarms | One-time alarms and reminders with typed times |
| Money | Balances and spending, read only |
| Health | Readiness, sleep and check-in history |
| Chats | The Sunny workspace: the conversation in the middle, folded tool steps, approvals inline, a side pane for long code, tables and tool output, and a drawer with context, agents, memory and past chats |
| Settings | Sections for connections, notifications, sleep, night jobs, models and compute, devices and sign-ins, and this installation |

Ctrl K reaches every page and action. On a phone, Menu opens the page list and Search opens the
same command palette.

## Keyboard shortcuts

Press ? for the full list. Shortcuts pause while you type in a field or a dialog is open.

| Keys | What they do |
| --- | --- |
| Ctrl K (⌘ K on a Mac) | Command palette |
| ? | Keyboard shortcuts |
| / | Search this page, or open the palette |
| G, then a letter | Go to a page: W Workspace, K Calendar, D Dashboard, B Debrief, O Observer, T To-dos, L Shopping, E Mail, A Alarms, H Health, M Money, C Chats, P Projects, S Subagents, Q Ask, N Network, comma Settings |
| N | New page, event, chat, to-do, shopping item, alarm or project, on that page |
| Ctrl B (⌘ B on a Mac) | Hide or show the sidebar |
| Ctrl . (⌘ . on a Mac) | In Chats: show or hide the context drawer |
| Escape | In Chats: close the side pane |
| E | Edit the dashboard layout |
| [ and ] | Debrief: an earlier or later day |
| Enter, Shift Enter | In a chat: send, or start a new line |
| / at the start of a message | In a chat: commands: /new, /ask, /split, /model, /rename, /move, /stop |
| @ | In a chat: attach a server file |

## Workspace and notes

Every page is a markdown file in the vault, so Obsidian and any other editor can open it, and a
change made there shows in Sunny OS within about ten seconds. Pages hold other pages to any depth.
Writing, search and the calendar use no model, so they work when Hermes or the model is down.

The Workspace tab has its own list on the left: Home, Calendar, To-dos, Shopping and Projects, then
your favorites and the page tree. On a phone the first five are a row at the top. Home shows a little
of each.

- **Write.** Type `/` for headings, to-dos, lists, toggles, callouts, code, a table, a picture, a
  page or a database inside this one, or a date, and `[[` to link a page. Bold, headings and links
  show as they will look; their marks return where the cursor is. Clicking a link to a page that does
  not exist offers to make it. Tables are edited in place.
- **Blocks.** Point at a block for its handle: drag it to move the block, click it to copy, delete or
  turn it into another kind, or press + to add one under it. Ctrl / opens the same menu at the
  cursor, and Ctrl Shift with the up or down arrow moves the block.
- **Pictures and files.** Paste, drop or pick them. They are kept in the vault's `files` folder, up to
  20 MB each. Drag a picture's edge to size it. Text pasted from a web page becomes markdown, and an
  address pasted over selected words makes them a link.
- **Looks.** More, Icon, cover and font. A page can be a favorite, full width, in small text, in serif
  or mono, or locked. Assistants cannot change a locked page.
- **Properties** stand under the name: status, tags, dates or anything else. They are the lines between
  `---` at the top of the file.
- **Databases.** More, Turn into a database, or `/database`. The pages inside are its rows, and its
  columns are their properties. Show it as a table, board, gallery, list, calendar or timeline, each
  with its own filters, order, hidden columns and totals. A row opens beside it as a full page. On a
  timeline, drag a bar to move its dates or an end to stretch it.
- **Formulas and rollups.** A column can hold a formula, written as in Notion:
  `prop("Price") * prop("Count")`, `if(prop("Done"), "Yes", "No")`,
  `dateBetween(prop("Due"), today(), "days")`. Its settings show the answer for the first row, or what
  is wrong, while you type. A column of Pages names other pages, and a rollup gathers one property of
  them: all of it, how many, the sum, average, least or most, or the percent that is done. A rollup
  does not see formulas of the other database.
- **Columns side by side.** `/2 columns` or `/3 columns`, then type in each. On a phone they go under
  each other.
- **Synced from another page.** `![[Page]]` or `![[Page#Heading]]` on a line of its own shows that page or
  section here, and follows it as it changes. It is edited where it lives, not in the copy.
- **Other sites.** `![](address)` on a line of its own shows a player or board from YouTube, Vimeo,
  Spotify, Figma, Loom or a Google Maps embed address. Nothing is asked of the site until you press
  Show, and it then learns the address of your Sunny OS, not of the page. Any other address becomes a
  card with a link.
- **Equations.** `$x^2$` in a line, or between lines of `$$`, in LaTeX.
- **Buttons.** `/button` makes one that adds text under itself (`add: - [ ] Water the plants`) or makes a
  page (`page: notes`, with `template:` and `title:` if you like). `{today}` and `{tomorrow}` in the
  text become dates.
- **Comments.** `%%words%%`, or Ctrl Shift M on selected words: a note to yourself that looks like one.
- **Templates.** Any page in a folder called `templates` can be chosen when making a new page.
- **Save.** Pages save by themselves about a second after you stop typing. Without a connection the
  text stays on that device and is sent later. When a page changed on two devices, both changes are
  kept: merged, or, when the same lines changed, the second text becomes a page called "other
  version".
- **Projects.** A page in `projects` is a project. It has a status, its own to-dos, and a Memory
  page (`__m.md`) that Sunny reads first.
- **Versions and Trash.** Versions shows earlier texts of a page and can bring one back. Move to
  trash keeps the files in the vault's `.trash` folder. Nothing is deleted by itself.
- **Import from Notion.** Import, under the page tree. In Notion on a computer: Settings, General,
  Export all workspace content, as Markdown & CSV, with **Include private pages** turned on (it is
  off at first). Notion emails a link to a zip; pick that file here. Pages keep their order inside
  each other, databases keep their columns and rows, and links, pictures, callouts and files come
  along. A database called Projects joins your projects. Nothing is overwritten, a second import only
  adds pages that are new, and **Take it back** puts everything it brought in the trash. Not in
  Notion's export, so not here: icons, covers, comments, colors, and the filters of a view. Columns
  side by side come as one column. It works in a browser, not yet in the desktop app.
- **Order.** Drag a page onto another to move it inside, or to the top edge of one to put it in
  front. Renaming or moving a page updates every link to it.

**Sunny and Claude** can read and write the workspace once each has a key
(`deploy/assistants.md`). While one writes in the page you have open, you see the words appear behind
a cursor with its name, and you can keep typing. Elsewhere a notice says where it is writing. Its
edits are in Versions under its name.

**Quick add** (press C on any page) keeps a thought in the Inbox page, or makes a to-do or an event
from a line such as "lunch with Ana friday 1pm". What was typed stays if the box is closed. **Export**,
under the page tree, downloads the whole vault as a zip of the same plain files. **Undo** shows for a
few seconds after a page is moved or trashed and after a to-do is ticked.

Not there, beside what needs other people: editing a synced section from its copy, forms, charts and
drawing the width of columns.

Each folder also gets a contents file, `__d.md`, with one line per page, so an assistant can read
that instead of every page. Folders that Sunny OS writes itself (Hermes, Health checks and
debriefs) can be read but not changed.

## Calendar and events

An event is also a page, in the `calendar` folder, so it can hold notes. It can repeat daily, on
weekdays, weekly, every two weeks, monthly or yearly, and one day can be left out. Linked calendars
(`SUNNY_OS_ICS_URLS`) show beside Sunny's own events in grey and are changed where they come from.
Adding an event to Google Calendar from here is not built.

**On your phone** makes a private address that the iPhone's Calendar app can subscribe to, so
Sunny's events show there. The phone reads it only while Tailscale is connected.

## Asking Sunny

The Ask page answers questions about Sunny OS from its own documents. If a question names something
that is not connected, the answer says so and names the settings it needs. A model writes the answer
through Hermes only when the documents cover the question. Sunny cannot look up your own data, the
web, mail or devices from this page.

When the documents do not cover a question, **Let Sunny work it out** opens a chat with it, where Sunny
can use its tools, the workspace and the web.

## When Sunny asks you something

In a chat Sunny may ask a question when it cannot settle something alone. It shows as a card under the
conversation: pick an answer, type your own, or leave it to Sunny. The chat waits about a minute and a
half, then goes on without you. A notice also goes to your phone, without the question's words. While
you sleep nothing is asked, so work overnight never waits.

## Sunny's voice

Once a speech server is connected, Sunny can speak. **Listen** beside a reply, an answer on the Ask
page or a debrief reads it aloud, and the button becomes Stop. In a chat, L reads the last reply or
stops.

Settings, under Voice, has the voice itself: pick one, mix a second one in by as much as you like, set
the speed, and press Hear it before you save. Sunny has the same voice on every device. Below it you
choose, for this device only, when replies are read aloud by themselves: never, when you speak, or
always. "When I speak" means a message you dictate gets a spoken reply and a typed one does not.

A reply is read while Sunny is still writing it, and goes on when you open another page, where a small
note lets you stop it. Code, tables and pictures are named, not read out. If Sunny asks you something
or needs an approval meanwhile, it says so. Dictating or sending a new message stops the voice.

To dictate, press Voice in the message box, speak, and press Stop. The words land in the box for you to
read before sending. A phone's browser only allows the microphone over HTTPS.

## Compute queue and priority

Calls that Sunny OS makes to a model wait in a compute queue, so work you need now runs before work
that can wait. There are three classes: now, for Ask, the brain dump, speech and a night run you
start yourself; soon, for work needed by a known time, which nothing uses yet; and later, for the
jobs that run while you sleep. One model call runs at a time unless `SUNNY_OS_MODEL_CONCURRENCY`
says otherwise. A running call is never interrupted: a new urgent one goes next. Work that has been
passed over four times gets the next turn, so it is not starved.

Speech to text and text to speech have their own queue, so speech does not wait for a model call.
If both are on one server they share a queue. Settings, under Compute queue, shows what is running
and waiting, without any of its text.

The queue cannot order chat prompts sent from the Chats page, or Hermes's own scheduled jobs and
subagents. Those go to Hermes directly.

## Alarms and reminders

Open the Alarms page, type what it is and when, for example "tomorrow at 7" or "in 20 minutes",
check the time as read and confirm. An alarm goes out when due, even while sleeping. A reminder waits
until you wake. Repeating alarms are not built.

## Notifications

Sunny OS pushes through the Home Assistant companion app. Set the values listed in Setup needed,
restart core and use Send test in Settings. Alarms are sent as critical alerts, which bypass silent
and Do Not Disturb.

## Devices and logins

The Network page lists your devices: name, addresses, what each is for, and its logins. A login is a
user name, a port, how it signs in and where its key or password is kept, for example Vaultwarden or
a key file's path. Never type the password or key itself: Sunny OS does not store it.

Import reads what `tailscale status` prints, an SSH config, or both pasted together. It joins
entries that share an address and keeps what you already wrote.

Sunny gets the list as a Hermes skill called `my-devices` a few seconds after each change, and the
panel says whether that worked. It holds for every chat and scheduled job. Tick "Sunny may use this
login" for the ones Sunny may sign in with; the key must be on the machine Hermes runs on. Sunny is
told the other logins exist and not to use them. That is an instruction, not a lock: what a key can
do is set on the device. The model Sunny runs on sees the list.

## The network diagram

The top of the Network page draws your lab: the internet, then each device under what it connects
to. In a device's form, "Connects to" is the device it is plugged into, or the internet for your
router. "By" says cable, Wi-Fi or VPN, and "Speed" is a cable's negotiated speed: thicker lines are
faster. Wi-Fi is dotted and a VPN dashed. Devices that list no connection sit in a band at the
bottom, with anything core calls that is not in your list.

A card shows the model, addresses, network, system, hardware, what runs on it, and what core calls
there and whether it answered. "online" and "offline" come from system metrics, so only machines
that report metrics have them. Tick "Sunny OS runs on this device" on the machine core runs on; its
card is outlined in orange and holds core's folders.

Networks, in the devices panel, lists your LAN and VLANs with their subnets; each device can sit on
one. Nothing is scanned: the diagram shows what you typed and what core's settings say.

## Hermes notes in Obsidian

About once an hour Sunny OS copies each Hermes profile's SOUL, memory, notes about you and skills
into a `Hermes` folder inside the vault. In Obsidian choose Open folder as vault and pick the vault
folder; Settings shows where it is and has a Copy now button. The copy is one way: changes made in
Obsidian are overwritten.

## Connecting things

Put settings in `.env` for a local run or `deploy/.env` on the Docker host, set
`SUNNY_OS_FIXTURES=0` and restart core. Settings, under Integrations, shows what is connected, when
it was last checked and when a declared key expires.

| To connect | Set |
| --- | --- |
| Hermes, which runs the agents and every model call | `HERMES_URL` and `HERMES_DASHBOARD_SESSION_TOKEN` |
| Connect or add a calendar for events | `SUNNY_OS_ICS_URLS`, the secret iCal address of each calendar |
| Connect weather and air pressure | `OPENWEATHER_API_KEY`, `SUNNY_OS_LAT` and `SUNNY_OS_LON` |
| Connect or set up the Garmin watch for sleep and readiness | `GARMIN_EMAIL` and `GARMIN_PASSWORD` |
| Connect money | `SUNNY_OS_MONEY_CSV_DIR`, a folder of CSV exports |
| Connect system metrics from servers | `SUNNY_OS_METRICS_TARGETS` |
| Connect Home Assistant notifications | `SUNNY_OS_HOMEASSISTANT_URL`, `SUNNY_OS_HOMEASSISTANT_TOKEN` and `SUNNY_OS_HOMEASSISTANT_NOTIFY` |
| Connect speech to text for transcription and dictation | `SUNNY_OS_STT_URL`, a local faster-whisper server (`deploy/speech.md`) |
| Connect text to speech, Sunny's voice | `SUNNY_OS_TTS_URL`, a local Kokoro server, and `SUNNY_OS_SPEECH_KEY` if it asks for a key (`deploy/speech.md`) |
| Connect the projects folder for the Project Wizard | `SUNNY_OS_PROJECTS_DIR`, an existing folder |
| Connect the Obsidian vault | `SUNNY_OS_VAULT_DIR` |
| Set or change your password | `uv run core set-password` on the host; it signs out everywhere |
| Connect Sunny, Claude or another assistant to the workspace | A key of type Assistant from Settings, then the steps in `deploy/assistants.md` |
| Make a key for the Pi screen or iPhone shortcuts | Settings, or `uv run core pair --name phone --preset phone` |

## Weekly check

On Sundays at 04:00 core checks itself, and Settings has a Run now button. It lists the week's logged
errors and warnings, connections that do not answer, keys that expire within 30 days
(`SUNNY_OS_KEY_EXPIRY`), questions Sunny could not answer, notifications and night jobs that failed,
and problems in the vault: empty notes, links to notes that do not exist and files that cannot be
read. The report is saved in the vault's `Health checks` folder. No model is asked. If core was off
on Sunday, the check runs when it next starts.

## Sample data

With `SUNNY_OS_FIXTURES=1` the whole app runs on sample data with no credentials. The sidebar says
"fixture data". Nothing real is read or sent.

## Not connected

Sunny OS has no mail or email, Spotify, Home Assistant presence or device control, photo calorie tracking, or microphone capture.
