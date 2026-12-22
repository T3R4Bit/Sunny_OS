"""Wire types. The TypeScript client is generated from these, so they are the only definition."""

from __future__ import annotations

import ipaddress
from datetime import date
from typing import Annotated, Any, Literal

from pydantic import AfterValidator, BaseModel, Field, StringConstraints


class Model(BaseModel):
    pass


class Ok(Model):
    ok: bool = True


# ── auth ──────────────────────────────────────────────────────────────────────


class SessionInfo(Model):
    authenticated: bool
    fixtures: bool
    device_id: str | None = None
    device_name: str | None = None
    scopes: list[str] = Field(default_factory=list)


class LoginRequest(Model):
    username: str = Field(max_length=64)
    password: str = Field(max_length=256)
    client: Literal["web", "desktop"] = "web"
    #: A one-time code, when core asks for one.
    code: str | None = Field(default=None, max_length=12)
    #: What the desktop app was given after its last code. A browser sends a cookie.
    trusted: str | None = Field(default=None, max_length=200)


class LoginResult(SessionInfo):
    #: Given to the desktop app only, which keeps it in the OS keychain. A browser gets a cookie.
    token: str | None = None
    #: Desktop only: send this next time instead of a code.
    trusted: str | None = None


class DesktopUpdate(Model):
    #: Empty when this core was built without a desktop installer.
    version: str | None = None
    signature: str | None = None


UpdateStatus = Literal[
    "running", "current", "skipped", "updated", "reverted", "revert_failed", "error"
]


class ServerUpdateRun(Model):
    """One run of the server's update script. Times are in seconds."""

    started_at: str
    finished_at: str | None = None
    status: UpdateStatus
    from_version: str = ""
    to_version: str = ""
    pull_s: float | None = None
    restart_s: float | None = None
    #: From the restart to the first of the healthy answers in a row.
    boot_s: float | None = None
    revert_s: float | None = None
    total_s: float | None = None
    error: str = ""


class ServerUpdates(Model):
    #: False until the update script on the server has written its first result.
    configured: bool = False
    last: ServerUpdateRun | None = None
    #: Finished runs, newest first, at most ten.
    history: list[ServerUpdateRun] = []


class KeyRequest(Model):
    key: str = Field(max_length=200)


class FixtureLoginRequest(Model):
    profile: Literal["web", "desktop", "kiosk"] = "web"


class DeviceRow(Model):
    id: str
    name: str
    kind: Literal["session", "key"]
    scopes: list[str]
    created_at: str
    last_seen: str | None = None
    #: The tailnet address it was last used from.
    last_ip: str | None = None
    revoked_at: str | None = None


class DeviceCreate(Model):
    name: str = Field(min_length=1, max_length=60)
    preset: Literal["phone", "kiosk", "updater", "assistant"]


class DeviceCreated(Model):
    id: str
    token: str
    scopes: list[str]


# ── the Pi screen ─────────────────────────────────────────────────────────────

PiAction = Literal["check", "install"]


class PiAsk(Model):
    action: PiAction


class PiUpdate(Model):
    pending: PiAction | None = None
    request_id: str | None = None
    requested_at: str | None = None
    last_action: PiAction | None = None
    ok: bool | None = None
    message: str = ""
    finished_at: str | None = None
    #: How many system packages have a newer version, as of the last report.
    waiting: int | None = None
    packages: list[str] = Field(default_factory=list)
    seen_at: str | None = None
    online: bool = False


class PiTask(Model):
    request_id: str | None = None
    action: PiAction | None = None


class PiReport(Model):
    request_id: str = Field(max_length=32)
    ok: bool
    waiting: int = Field(default=0, ge=0, le=100_000)
    packages: list[Annotated[str, Field(max_length=100)]] = Field(
        default_factory=list, max_length=50
    )
    message: str = Field(default="", max_length=300)


class Build(Model):
    version: str
    #: The scripts and styles the page core serves now asks for. Their names change with each build.
    assets: list[str]


# ── sleep ─────────────────────────────────────────────────────────────────────

SleepStateName = Literal["awake", "sleeping", "cant_sleep", "waking"]


class PendingChange(Model):
    to: SleepStateName
    kind: Literal["auto_sleep", "propose_cant_sleep"]
    deadline: str | None = None
    score: float


class SleepState(Model):
    state: SleepStateName
    since: str
    logging_day: str
    score: float
    pending: PendingChange | None = None
    dim: bool = False
    queued_alerts: int = 0


class SleepToggle(Model):
    state: Literal["awake", "sleeping", "cant_sleep"]


class Phrase(Model):
    text: str = Field(max_length=200)


class SignalIn(Model):
    kind: Literal[
        "sleep_focus",
        "alarm",
        "alarm_set",
        "desktop",
        "activity",
        "pi_touch",
        "manual",
    ]
    value: str = Field(max_length=40)
    ts: str | None = None


class ActivityIn(Model):
    kind: Literal["app", "chat", "touch"] = "app"


class TransitionRow(Model):
    id: int
    ts: str
    logging_day: str
    from_state: str
    to_state: str
    score: float
    reason: str
    signals: list[str]
    corrected_state: str | None = None
    corrected_ts: str | None = None
    note: str | None = None


class Correction(Model):
    state: SleepStateName
    ts: str
    note: str = Field("", max_length=300)


class SleepLog(Model):
    transitions: list[TransitionRow]
    bedtime: str
    wake_time: str
    learned_from_nights: int


class SignalAccepted(Model):
    ok: bool = True
    state: SleepStateName


# ── widgets ───────────────────────────────────────────────────────────────────


class WidgetState(Model):
    key: str
    status: Literal["ok", "stale", "error", "unconfigured"]
    updated_at: str | None = None
    error: str | None = None
    data: Any = None


class CalendarEvent(Model):
    id: str
    title: str
    start: str
    end: str
    location: str | None = None
    #: ``sunny`` for an event kept in the workspace, ``calendar`` for one from a linked calendar.
    source: str = "calendar"
    all_day: bool = False
    #: The workspace page of an event kept here, where it can be changed.
    page: str | None = None


class EventsData(Model):
    events: list[CalendarEvent]


class TaskItem(Model):
    id: str
    title: str
    due: str | None = None
    category: str = ""
    done: bool = False
    #: The workspace page of the project it belongs to.
    project: str = ""


class TasksData(Model):
    open: list[TaskItem]
    done_today: list[TaskItem]


class TaskInput(Model):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    due: date | None = None
    #: Left as it is when not given; empty takes the to-do out of its project.
    project: str | None = Field(default=None, max_length=1200)


# ── the workspace ─────────────────────────────────────────────────────────────

PagePath = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1200)]


def _not_reserved(name: str) -> str:
    if name.casefold() == "database":
        raise ValueError("that name is used by Sunny OS")
    return name


class PageRow(Model):
    """A page in the tree. Its path is its file in the vault, without ``.md``."""

    path: str
    title: str
    parent: str = ""
    #: Its first line of writing.
    summary: str = ""
    updated_at: str = ""
    #: A folder that has no page of its own.
    folder_only: bool = False
    #: Written by Sunny OS, so changes here would be lost.
    read_only: bool = False
    project: bool = False
    #: A project's own word for where it stands.
    status: str = ""
    event: bool = False
    #: One emoji or character the owner chose for it.
    icon: str = ""
    favorite: bool = False
    #: Its pages are rows with columns.
    database: bool = False
    #: The sidebar section a page at the top of the workspace is in. Empty for none.
    category: str = ""


#: A sidebar section's name.
CategoryName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=40, pattern=r"^[^\r\n]*$"),
]


class Category(Model):
    """A section of the sidebar, and the pages at the top of the workspace that are in it."""

    name: CategoryName
    #: Names of pages and folders at the top, in no particular order: the tree's own order holds.
    pages: list[Annotated[str, StringConstraints(max_length=200)]] = Field(
        default_factory=list, max_length=1000
    )


class Categories(Model):
    """Every section, in the order the sidebar shows them."""

    categories: list[Category] = Field(max_length=40)


class PageList(Model):
    """Every page, parents before what is inside them, in the order to show."""

    pages: list[PageRow]
    #: The sidebar's sections in order, empty ones as well.
    categories: list[str] = Field(default_factory=list)


class PageDetail(PageRow):
    text: str
    #: Names this exact text. A save says which version it started from.
    version: str
    #: Who saved it last, when known.
    author: str = ""
    created_at: str = ""
    #: The owner locked it, so it is not changed by accident, and assistants cannot change it.
    locked: bool = False
    #: Text and lists at the top of the page, as they are shown above it.
    props: dict[str, str | list[str]] = Field(default_factory=dict)
    #: Pages that link here.
    backlinks: list[str] = Field(default_factory=list)


class PageNew(Model):
    parent: PagePath = ""
    title: str = Field(min_length=1, max_length=200)
    text: str = Field(default="", max_length=500_000)
    #: Pick a free name, such as "Untitled 2", rather than refuse one that is taken.
    free: bool = False
    #: A page to start from. Its text and properties are copied.
    template: PagePath | None = None
    #: The sidebar section to put a page at the top of the workspace in.
    category: CategoryName | None = None


class PageSave(Model):
    path: PagePath
    text: str = Field(max_length=500_000)
    #: The version the text was written from.
    base: str = Field(max_length=64)


class PageSaved(Model):
    page: PageDetail
    #: The page had changed meanwhile, and both sets of changes are in it now.
    merged: bool = False
    #: The page had changed on the same lines. The text sent was kept as this page instead.
    copy_path: str | None = None


class PageMove(Model):
    path: PagePath
    #: Left out to stay in the same folder; empty for the top.
    parent: PagePath | None = None
    title: str | None = Field(default=None, min_length=1, max_length=200)
    #: The name of the page to come in front of; empty for the end.
    before: str | None = Field(default=None, max_length=200)


#: A property's or a column's name. Its letters may be from any language.
PropName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, pattern=r"^[^\W\d_][\w -]{0,39}$"),
    AfterValidator(_not_reserved),
]
PropText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
PropValue = PropText | Annotated[list[PropText], Field(max_length=100)]


class PageProps(Model):
    """Properties to set at the top of a page, or to take away when null."""

    path: PagePath
    props: dict[PropName, PropValue | None] = Field(min_length=1, max_length=40)


class PageAt(Model):
    path: PagePath


class ImportResult(Model):
    """What a Notion export brought in."""

    pages: int
    databases: int
    #: How many of the pages became projects.
    projects: int
    files: int
    #: Pages that were here from an earlier import, and were left as they are.
    kept: int
    #: The pages to put in the trash to take the import back.
    roots: list[str]
    #: What could not be brought in, and how many more there are than these.
    skipped: list[str]
    more: int = 0


class FileNew(Model):
    """A picture or other file for a page. It is kept in the vault's ``files`` folder."""

    name: str = Field(min_length=1, max_length=200)
    #: Base64, which the desktop app can also carry.
    data: str = Field(max_length=28_000_000)


class FileData(Model):
    name: str
    type: str
    data: str


ColumnKind = Literal[
    "text", "number", "select", "multi", "date", "checkbox", "url", "page", "created", "edited",
    "formula", "rollup",
]  # fmt: skip


class DatabaseColumn(Model):
    """A column. Its cells are properties of the pages in the database, under its name."""

    name: PropName
    kind: ColumnKind = "text"
    #: The choices of a ``select`` or ``multi`` column, in order.
    options: list[Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]] = Field(
        default_factory=list, max_length=100
    )
    #: What a ``formula`` column works out, such as ``prop("Price") * prop("Count")``. Clients work
    #: it out: core only keeps it.
    formula: str = Field(default_factory=str, max_length=2000)
    #: A ``rollup`` gathers the property ``target`` of the pages that the column ``relation`` names.
    #: An empty target is their name.
    relation: str = Field(default_factory=str, max_length=40)
    target: str = Field(default_factory=str, max_length=40)
    show: Literal["list", "count", "sum", "average", "least", "most", "ticked"] = Field(
        default_factory=lambda: "list"
    )


class DatabaseFilter(Model):
    column: str = Field(max_length=40)
    op: Literal[
        "is", "is not", "contains", "lacks", "is empty", "is not empty", "before", "after",
        "more than", "less than",
    ]  # fmt: skip
    value: str = Field(default="", max_length=200)


class DatabaseView(Model):
    name: str = Field(min_length=1, max_length=60)
    kind: Literal["table", "board", "gallery", "list", "calendar", "timeline"] = "table"
    #: The column a board has its lanes from, and the one a calendar or timeline places pages by.
    group: str = Field(default="", max_length=40)
    date: str = Field(default="", max_length=40)
    #: Where a page ends on a timeline. Without one it takes a day.
    end: str = Field(default_factory=str, max_length=40)
    sort: str = Field(default="", max_length=40)
    descending: bool = False
    filters: list[DatabaseFilter] = Field(default_factory=list, max_length=20)
    hidden: list[str] = Field(default_factory=list, max_length=40)
    #: A sum or the like under a column.
    totals: dict[str, Literal["filled", "sum", "average", "least", "most"]] = Field(
        default_factory=dict
    )


class DatabaseInfo(Model):
    columns: list[DatabaseColumn] = Field(default_factory=list, max_length=40)
    views: list[DatabaseView] = Field(default_factory=list, max_length=20)
    #: What a new row's page starts with, when it is made with no text of its own.
    template: str = Field(default_factory=str, max_length=20_000)


class DatabaseRow(Model):
    path: str
    title: str
    icon: str = ""
    summary: str = ""
    props: dict[str, str | list[str]]
    created_at: str
    updated_at: str


class DatabaseRelated(Model):
    title: str
    props: dict[str, str | list[str]]


class DatabaseData(Model):
    path: str
    info: DatabaseInfo
    rows: list[DatabaseRow]
    #: The pages that rollups read, by the name the rows give them.
    related: dict[str, DatabaseRelated] = Field(default_factory=dict)


class DatabaseSave(Model):
    path: PagePath
    info: DatabaseInfo
    #: A ready-made set of columns and views, used in place of ``info``.
    starter: Literal["recipes"] | None = None


class ColumnRename(Model):
    path: PagePath
    old: PropName
    new: PropName


class DatabaseRowNew(Model):
    path: PagePath
    title: str = Field(default="Untitled", min_length=1, max_length=100)
    props: dict[PropName, PropValue] = Field(default_factory=dict, max_length=40)
    text: str = Field(default="", max_length=500_000)


class PageLink(Model):
    """What a link means: a page, or nothing yet."""

    path: str | None = None


class PageHit(Model):
    path: str
    title: str
    excerpt: str


class PageHits(Model):
    hits: list[PageHit]


class PageVersion(Model):
    id: int
    author: str
    saved_at: str
    #: In characters.
    size: int


class PageVersions(Model):
    versions: list[PageVersion]


class PageVersionText(Model):
    text: str


class TrashedPage(Model):
    id: str
    path: str
    title: str
    pages: int
    trashed_at: str


class TrashList(Model):
    pages: list[TrashedPage]


class TrashRef(Model):
    id: str = Field(max_length=40)


class PagesChanged(Model):
    """Pushed when pages change, so open clients read them again."""

    paths: list[str]
    #: Pages that are no longer where they were, and where they went.
    moved: dict[str, str] = Field(default_factory=dict)
    gone: list[str] = Field(default_factory=list)
    #: Pages an assistant just wrote in, with its name.
    by: dict[str, str] = Field(default_factory=dict)
    #: The sidebar's categories changed, here or in the top folder's contents file.
    categories: bool = False


Repeat = Literal["", "daily", "weekdays", "weekly", "every 2 weeks", "monthly", "yearly"]


class EventIn(Model):
    """An event to keep in the workspace. Times are the owner's local time."""

    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    #: ``2026-12-20`` for a whole day, ``2026-12-20T14:00`` for a time.
    start: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$")
    #: The last day, or the time it ends. Without one: that day, or one hour.
    end: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$")
    location: str = Field(default="", max_length=200)
    repeat: Repeat = ""
    #: The last day it repeats.
    until: date | None = None


class EventChange(EventIn):
    page: PagePath


class EventSkip(Model):
    """Leaves one day out of an event that repeats."""

    page: PagePath
    day: date


class EventDetail(EventIn):
    """An event as it is kept, before its repeats are worked out."""

    page: str


class Line(Model):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]


class LineRead(Model):
    """A typed line with its time taken out, when it holds one. Nothing is stored."""

    title: str
    #: A day, or a local time, as ``EventIn`` takes them.
    start: str | None = None
    end: str | None = None


class CalendarRange(Model):
    events: list[CalendarEvent]
    #: To-dos due in these days.
    todos: list[TaskItem]
    #: Set when linked calendars could not be read, so some events may be missing.
    problem: str = ""


class CalendarFeed(Model):
    """The private address another calendar app reads the owner's events from."""

    path: str | None = None


class ShoppingItem(Model):
    id: str
    name: str
    done: bool = False


class ShoppingData(Model):
    items: list[ShoppingItem]
    got: list[ShoppingItem]


class ShoppingInput(Model):
    """One or more items, separated by commas or lines."""

    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class ApprovalItem(Model):
    id: str
    session_id: str
    session_title: str
    project: str | None = None
    command: str
    description: str
    choices: list[str]
    created_at: str


class ApprovalsData(Model):
    pending: list[ApprovalItem]


class QuestionItem(Model):
    """Something an agent asked the owner. Its turn waits for the answer, for a minute or so."""

    id: str
    session_id: str
    session_title: str
    project: str | None = None
    question: str
    #: Suggested answers. The owner may always use other words.
    choices: list[str] = Field(default_factory=list)
    #: Whether more than one of them may be picked.
    multi: bool = False
    created_at: str


class QuestionsData(Model):
    pending: list[QuestionItem]


class QuestionAnswer(Model):
    #: What was picked or typed. None of it skips the question.
    answers: list[Annotated[str, StringConstraints(strip_whitespace=True, max_length=4000)]] = (
        Field(default_factory=list, max_length=20)
    )


class LiveSession(Model):
    id: str
    title: str
    project: str | None = None
    profile: str
    status: str
    tool: str | None = None
    tool_started_at: str | None = None


class AgentData(Model):
    sessions: list[LiveSession]
    gateway_latency_ms: int | None = None
    version: str | None = None


class ReadinessComponent(Model):
    name: str
    score: int | None
    weight: float


class ReadinessData(Model):
    day: str
    score: int | None
    components: list[ReadinessComponent]
    sleep_minutes: int | None = None
    sleep_quality: int | None = None
    trend: list[int | None]


class WeatherData(Model):
    location: str
    temp_f: float
    conditions: str
    high_f: float
    low_f: float
    tomorrow: str
    pressure_hpa: float
    pressure_change_24h: float | None = None
    pressure_series: list[float]


class MoneySnapshot(Model):
    net_worth: float
    cash: float
    spend_month: float
    spend_prev_month: float
    bills_due: int
    flags: int


class HostStat(Model):
    name: str
    online: bool
    cpu: float | None = None
    ram: float | None = None
    disk: float | None = None
    gpu: float | None = None
    gpu_mem: float | None = None
    gpu_temp: float | None = None


class SystemData(Model):
    hosts: list[HostStat]


class ProjectActivity(Model):
    id: str
    name: str
    profile: str
    sessions_7d: int
    commits_7d: int
    last_active: str | None = None


class ActivityData(Model):
    projects: list[ProjectActivity]


class LayoutItem(Model):
    id: str
    size: Literal["S", "M", "L"]
    x: int
    y: int
    hidden: bool = False


class Layout(Model):
    items: list[LayoutItem]


# ── deep stats ────────────────────────────────────────────────────────────────


class Point(Model):
    day: str
    value: float | None


class Series(Model):
    id: str
    label: str
    unit: str = ""
    points: list[Point]


class Bar(Model):
    label: str
    value: float
    previous: float | None = None


class Bill(Model):
    name: str
    due: str
    amount: float


class StatsSection(Model):
    id: str
    status: Literal["ok", "unconfigured", "error"] = "ok"
    series: list[Series] = Field(default_factory=list)
    bars: list[Bar] = Field(default_factory=list)
    bills: list[Bill] = Field(default_factory=list)


class Stats(Model):
    sections: list[StatsSection]


# ── debrief ───────────────────────────────────────────────────────────────────


class Card(Model):
    id: str
    kind: Literal["idea", "suggestion", "fact", "report", "bill", "charge", "issue", "action"]
    title: str
    detail: str = ""
    status: Literal["open", "approved", "dismissed"] = "open"
    actions: list[Literal["approve", "dismiss", "revert", "report", "run"]] = Field(
        default_factory=list
    )


class DebriefLine(Model):
    text: str = ""
    card: Card | None = None
    task_id: str | None = None


class DebriefSection(Model):
    id: str
    label: str
    lines: list[DebriefLine]


class Debrief(Model):
    day: str
    mode: Literal["morning", "night"]
    generated_at: str
    reused: bool = False
    sections: list[DebriefSection]


class DebriefIndex(Model):
    default_mode: Literal["morning", "night"]
    today: str
    days: list[str]


class DebriefRequest(Model):
    mode: Literal["morning", "night"] | None = None
    day: str | None = None
    phrase: str | None = Field(None, max_length=200)


class CardAction(Model):
    action: Literal["approve", "dismiss", "revert"]


class Question(Model):
    id: str
    prompt: str
    options: list[str]
    answer: str | None = None


class CheckinData(Model):
    day: str
    questions: list[Question]


class Answer(Model):
    value: str = Field(max_length=40)


class DumpStart(Model):
    text: str = Field(min_length=1, max_length=20000)


class DumpAnswers(Model):
    answers: list[str] = Field(max_length=2)


class ProposedFact(Model):
    id: str
    text: str
    kind: str


class ProposedTask(Model):
    id: str
    title: str
    due: str | None = None
    category: str = ""


class Dump(Model):
    id: str
    state: Literal["questions", "proposal", "filed", "discarded"]
    summary: str = ""
    questions: list[str] = Field(default_factory=list)
    facts: list[ProposedFact] = Field(default_factory=list)
    tasks: list[ProposedTask] = Field(default_factory=list)


class DumpConfirm(Model):
    fact_ids: list[str]
    task_ids: list[str]


class ResearchTopic(Model):
    topic: str = Field(min_length=3, max_length=200)
    urls: list[str] = Field(default_factory=list, max_length=20)


class ResearchRow(Model):
    id: str
    topic: str
    status: str
    summary: str
    sources: int
    #: The links given, then the ones actually read.
    urls: list[str] = Field(default_factory=list)


class MailRow(Model):
    id: str
    #: Sender, subject and date come from the message headers, never from the model.
    sender_name: str
    sender_address: str
    subject: str
    sent_at: str
    #: Empty, with no category or score, when the reader's reply was rejected.
    summary: str
    category: str
    suspicion: int | None = None
    failed_checks: list[str]
    attachments: list[str]


class MailData(Model):
    configured: bool
    checked_at: str | None = None
    messages: list[MailRow]


class NightRun(Model):
    id: int
    night: str
    job: str
    status: str
    started_at: str
    finished_at: str | None = None
    spend_usd: float
    detail: dict[str, Any]


class NightRuns(Model):
    runs: list[NightRun]
    research: list[ResearchRow]


class SavedFact(Model):
    """Something Sunny keeps about you, filed from a brain dump or a debrief card."""

    id: str
    day: str
    text: str
    kind: str
    created_at: str


class FactList(Model):
    facts: list[SavedFact]


# ── observer ──────────────────────────────────────────────────────────────────

AgentEventType = Literal[
    "session_start",
    "session_end",
    "tool_start",
    "tool_end",
    "file_write",
    "commit",
    "approval",
    "approval_resolved",
    "error",
    "job_scheduled",
    "job_run",
]


class AgentEvent(Model):
    id: str
    ts: str
    type: AgentEventType
    node: str
    project: str
    profile: str = "default"
    session_id: str | None = None
    ref: str | None = None
    tool: str | None = None
    duration_ms: int | None = None
    action: str = ""
    run_at: str | None = None


class ObserverNode(Model):
    id: str
    label: str
    kind: Literal["project", "profile"]
    profile: str


class ObserverSnapshot(Model):
    nodes: list[ObserverNode]
    events: list[AgentEvent]
    latency_ms: int | None = None


# ── projects and chats ────────────────────────────────────────────────────────


class ProjectSummary(Model):
    id: str
    name: str
    profile: str
    path: str | None = None
    session_count: int = 0
    last_active: str | None = None
    cost_usd: float = 0


class ProfileGroup(Model):
    profile: str
    projects: list[ProjectSummary]


class ProjectList(Model):
    groups: list[ProfileGroup]


class ChatRow(Model):
    id: str
    profile: str
    title: str
    preview: str = ""
    last_active: str | None = None
    message_count: int = 0
    pinned: bool = False
    source: str = ""
    cwd: str | None = None


class ChatList(Model):
    chats: list[ChatRow]
    total: int


class BoardColumn(Model):
    name: str
    cards: list[str]


class GitFile(Model):
    path: str
    status: str
    # Hermes gives line counts for the whole tree only.
    added: int | None = None
    removed: int | None = None


class GitStatus(Model):
    branch: str | None = None
    ahead: int = 0
    behind: int = 0
    added: int = 0
    removed: int = 0
    files: list[GitFile] = Field(default_factory=list)


class Worktree(Model):
    path: str
    branch: str | None = None
    main: bool = False
    sessions: list[str] = Field(default_factory=list)


class ProjectDetail(Model):
    project: ProjectSummary
    sessions: list[ChatRow]
    board: list[BoardColumn] | None = None
    git: GitStatus | None = None
    worktrees: list[Worktree] = Field(default_factory=list)
    agents_md: str | None = None
    unavailable: list[str] = Field(default_factory=list)


class ToolCall(Model):
    id: str
    name: str
    context: str = ""
    summary: str = ""
    status: Literal["running", "done"] = "done"
    duration_ms: int | None = None


class ChatMessage(Model):
    id: str
    role: Literal["user", "assistant", "tool", "system"]
    text: str = ""
    tool: ToolCall | None = None
    ts: str | None = None


class ChatLink(Model):
    id: str
    profile: str
    title: str


class ChatThread(Model):
    chat: ChatRow
    messages: list[ChatMessage]
    running: bool = False
    live_id: str | None = None
    #: The model Hermes reports for the chat; empty when it does not say.
    model: str = ""
    # Set by Sunny OS for chats it split from one another.
    parent: ChatLink | None = None
    children: list[ChatLink] = Field(default_factory=list)


class ChatSplit(Model):
    profile: str = "default"
    tasks: list[
        Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
    ] = Field(min_length=1, max_length=4)
    request_id: str = Field(min_length=8, max_length=70)


class ChatSplitResult(Model):
    children: list[ChatLink]


class ChatPatch(Model):
    profile: str = "default"
    title: str | None = Field(None, max_length=200)
    pinned: bool | None = None


class ChatMove(Model):
    profile: str = "default"
    cwd: str


class SessionNew(Model):
    profile: str = "default"
    cwd: str | None = None
    title: str | None = Field(None, max_length=200)
    request_id: str = Field(min_length=8, max_length=80)


class SessionCreated(Model):
    id: str
    live_id: str


class PromptIn(Model):
    profile: str = "default"
    text: str = Field(min_length=1, max_length=100000)
    attachments: list[str] = Field(default_factory=list, max_length=20)


class PromptAccepted(Model):
    live_id: str
    status: str


class ApprovalDecision(Model):
    choice: Literal["once", "session", "always", "deny"]


class FileEntry(Model):
    name: str
    path: str
    directory: bool


class FileList(Model):
    path: str
    entries: list[FileEntry]


class Workspace(Model):
    name: str
    path: str


class Workspaces(Model):
    default_cwd: str
    items: list[Workspace]


# ── subagents ─────────────────────────────────────────────────────────────────


class Subagent(Model):
    """A child that Hermes is running for a conversation."""

    id: str
    session_id: str | None = None
    session_title: str | None = None
    parent_id: str | None = None
    depth: int = 0
    goal: str
    model: str | None = None
    status: str
    tool_count: int = 0
    last_tool: str | None = None
    started_at: str | None = None
    # Hermes takes controls only for a child of a session this connection is attached to.
    controllable: bool = False
    can_redirect: bool = False


class SubagentsData(Model):
    subagents: list[Subagent]
    paused: bool
    max_concurrent: int
    max_depth: int


class SubagentOutput(Model):
    available: bool = False
    text: str = ""
    truncated: bool = False


class SubagentRedirect(Model):
    text: str = Field(min_length=1, max_length=4000)


class RedirectResult(Model):
    # "queued" means Hermes took the text, not that the child has read it.
    status: Literal["queued", "rejected"]


class DelegationPause(Model):
    paused: bool


# ── money ─────────────────────────────────────────────────────────────────────


class Account(Model):
    id: str
    name: str
    kind: str
    balance: float
    as_of: str


class Recurring(Model):
    name: str
    amount: float
    cadence: str
    next_due: str


class Flag(Model):
    id: str
    date: str
    merchant: str
    amount: float
    reason: str


class Holding(Model):
    symbol: str
    name: str
    quantity: float
    value: float
    cost_basis: float | None = None


class Money(Model):
    status: Literal["ok", "unconfigured", "error"]
    source: str
    error: str | None = None
    accounts: list[Account] = Field(default_factory=list)
    categories: list[Bar] = Field(default_factory=list)
    recurring: list[Recurring] = Field(default_factory=list)
    bills: list[Bill] = Field(default_factory=list)
    flags: list[Flag] = Field(default_factory=list)
    holdings: list[Holding] = Field(default_factory=list)


# ── health ────────────────────────────────────────────────────────────────────


class HealthDay(Model):
    day: str
    sleep_minutes: int | None = None
    sleep_quality: int | None = None
    readiness: int | None = None
    stress: int | None = None
    body_battery: int | None = None
    resting_hr: int | None = None
    vo2max: float | None = None
    training_load: float | None = None
    pressure_hpa: float | None = None
    migraine: bool | None = None


class Correlation(Model):
    id: str
    title: str
    groups: list[Bar]
    days_with_data: int
    note: str


#: A model or provider name as Hermes writes it. No spaces and no leading dash: the live switch
#: takes it as part of a command line.
ModelName = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9~][A-Za-z0-9._:/@+~-]{0,199}$")]


class ModelProvider(Model):
    slug: str
    name: str
    models: list[str]
    current: bool = False


class ModelOptions(Model):
    providers: list[ModelProvider]
    #: The default for new chats.
    model: str = ""
    provider: str = ""
    profiles: list[str] = Field(default_factory=list)


class ModelChoice(Model):
    profile: str = "default"
    provider: ModelName
    model: ModelName
    #: Said yes to Hermes's warning about this model, such as its price.
    confirm: bool = False


class ModelResult(Model):
    #: False when Hermes wants a yes first; ``confirm_message`` says why.
    applied: bool
    confirm_message: str = ""
    warning: str = ""
    #: A reply is streaming, so the switch happens after it.
    deferred: bool = False


class NotesStatus(Model):
    """The copy of Hermes's notes kept in the vault."""

    folder: str
    last_copied: str | None = None
    files: int
    failed: list[str]
    error: str | None = None


class WeeklySection(Model):
    title: str
    ok: bool
    summary: str
    items: list[str]


class WeeklyReport(Model):
    """The Sunday check of core and the vault."""

    created_at: str
    to_look_at: int
    sections: list[WeeklySection]
    #: Where it was saved in the vault, if it could be.
    file: str | None = None


class WeeklyStatus(Model):
    report: WeeklyReport | None = None


class MigraineSpan(Model):
    """A run of days. ``answered`` is how many of them have a check-in answer."""

    start: str
    migraines: int
    answered: int


class MigraineTrend(Model):
    #: Seven days each, oldest first; the last one ends today.
    weeks: list[MigraineSpan]
    last_30: MigraineSpan
    previous_30: MigraineSpan


class HealthCheck(Model):
    """Whether last night's watch data arrived. Statements are facts."""

    state: Literal["complete", "partial", "missing", "waiting", "failed", "unconfigured"]
    #: The logging day the night began on.
    night: str
    missing: list[str] = Field(default_factory=list)
    statement: str


class Health(Model):
    status: Literal["ok", "unconfigured", "error"]
    error: str | None = None
    today: ReadinessData
    weights: dict[str, float]
    days: list[HealthDay]
    hints: list[str]
    correlations: list[Correlation]
    migraine: MigraineTrend
    last_sync: str | None = None
    check: HealthCheck


# ── settings ──────────────────────────────────────────────────────────────────


class SettingsInfo(Model):
    version: str
    fixtures: bool
    timezone: str
    hermes_tag: str
    vault_dir: str
    wake_alarm: str | None
    day_budget_usd: float
    night_budget_usd: float


class SettingsPatch(Model):
    wake_alarm: str | None = Field(None, pattern=r"^([01]\d|2[0-3]):[0-5]\d$|^$")


# ── ask ───────────────────────────────────────────────────────────────────────


class AskIn(Model):
    question: str = Field(min_length=1, max_length=500)


class Connection(Model):
    """One thing a question named, as the capability registry has it."""

    id: str
    name: str
    state: Literal["connected", "failing", "not_configured", "unchecked", "not_built"]
    fixture: bool = False
    detail: str = ""
    settings: list[str] = Field(default_factory=list)


class AnswerSource(Model):
    title: str
    excerpt: str


class AskAnswer(Model):
    #: False when the docs do not answer the question.
    covered: bool
    #: "model" when a model wrote the answer from the passages; "docs" otherwise.
    by: Literal["model", "docs"]
    answer: str
    note: str = ""
    connections: list[Connection] = Field(default_factory=list)
    sources: list[AnswerSource] = Field(default_factory=list)
    fixture: bool = False


# ── network map ───────────────────────────────────────────────────────────────

NetworkScope = Literal["core", "tailnet", "lan", "internet"]


class NetworkService(Model):
    id: str
    name: str
    status: Literal["not_configured", "connected", "failing", "unchecked"]
    port: int | None = None
    fixture: bool = False


class NetworkHost(Model):
    name: str
    #: Host name or address only. Empty for the machine core runs on.
    address: str
    scope: NetworkScope
    #: From system metrics; None when this machine reports none.
    online: bool | None = None
    services: list[NetworkService]
    #: Set when the owner listed this machine themself.
    machine_id: str | None = None


class NetworkMap(Model):
    hosts: list[NetworkHost]
    #: Integrations with nowhere to be drawn, usually because they are not configured.
    unplaced: list[str]


# ── voice ─────────────────────────────────────────────────────────────────────


class Recording(Model):
    type: str = Field(max_length=100)
    #: Base64, which the desktop app can also carry. At most 10 MB of audio.
    data: str = Field(min_length=1, max_length=14_000_000)


class Transcript(Model):
    text: str


VoiceName = Annotated[str, Field(min_length=1, max_length=200)]
VoiceSpeed = Annotated[float, Field(ge=0.7, le=1.5)]


class SpeakIn(Model):
    """A piece of a reply, in markdown. Core decides how it is said."""

    text: str = Field(min_length=1, max_length=4000)
    #: Only to try a voice out. Without them it is the voice Sunny has.
    voice: VoiceName | None = None
    speed: VoiceSpeed | None = None


class SpeechClip(Model):
    type: str
    #: Base64, and empty when there was nothing to say.
    data: str


class VoiceInfo(Model):
    #: Whether Sunny can speak, and hear, going by the last check of each server.
    speaks: bool
    hears: bool
    #: Why Sunny cannot speak.
    detail: str = ""
    voice: str
    speed: float


class VoiceIn(Model):
    voice: VoiceName
    speed: VoiceSpeed


class VoiceList(Model):
    voices: list[str]


# ── project wizard ────────────────────────────────────────────────────────────


class WizardQuestion(Model):
    id: Literal["name", "area", "goal"]
    text: str


class Wizard(Model):
    available: bool
    #: Why it cannot make a folder.
    reason: str = ""
    questions: list[WizardQuestion]
    areas: list[str]
    fixture: bool = False


class ProjectAnswers(Model):
    name: str = Field(min_length=1, max_length=80)
    area: str = Field(min_length=1, max_length=80)
    goal: str = Field(min_length=1, max_length=300)


class PlannedFile(Model):
    name: str
    content: str


class ProjectPlan(Model):
    ok: bool
    error: str = ""
    #: Under the projects folder, as area/project.
    folder: str = ""
    #: Where it is on the machine core runs on.
    path: str = ""
    files: list[PlannedFile] = Field(default_factory=list)
    created: bool = False


# ── capabilities ──────────────────────────────────────────────────────────────

CapabilityStatus = Literal["not_configured", "connected", "failing", "unchecked"]


class Capability(Model):
    """One integration. Carries setting names, never their values."""

    id: str
    name: str
    status: CapabilityStatus
    fixture: bool
    detail: str = ""
    settings: list[str] = Field(default_factory=list)
    last_checked: str | None = None
    last_ok: str | None = None
    key_expires: str | None = None
    expires_in_days: int | None = None


class CapabilityList(Model):
    items: list[Capability]


# ── notifications ─────────────────────────────────────────────────────────────

Tier = Literal["info", "important", "wake"]
ChannelId = Literal["homeassistant"]
DeliveryStatus = Literal[
    "queued",
    "pending",
    "sending",
    "sent",
    "failed",
    "rate_limited",
    "unavailable",
    "off",
    "cancelled",
]


class NotifyRoutes(Model):
    info: list[ChannelId]
    important: list[ChannelId]
    wake: list[ChannelId]


class NotifyChannel(Model):
    id: ChannelId
    name: str
    mode: Literal["real", "fixture", "unconfigured"]
    #: At most ``limit`` messages per ``window_seconds``; null when the channel has no limit.
    limit: int | None = None
    window_seconds: int | None = None


class Delivery(Model):
    id: int
    created_at: str
    tier: Tier
    #: Empty when the tier is routed nowhere.
    channel: str
    title: str
    body: str
    source: str
    status: DeliveryStatus
    attempts: int
    sent_at: str | None = None
    detail: str = ""


class NotifyOverview(Model):
    routes: NotifyRoutes
    channels: list[NotifyChannel]
    deliveries: list[Delivery]


class NotifyTest(Model):
    tier: Tier


class NotifyTestResult(Model):
    deliveries: list[Delivery]


# ── reminders ─────────────────────────────────────────────────────────────────

ReminderKind = Literal["alarm", "reminder"]


class Reminder(Model):
    id: str
    kind: ReminderKind
    title: str
    phrase: str
    due_at: str
    status: Literal["scheduled", "fired", "done"]
    fired_at: str | None = None
    done_at: str | None = None


class ReminderList(Model):
    #: The zone typed times are read in, and the one every device shows them in.
    timezone: str
    ringing: list[Reminder]
    upcoming: list[Reminder]
    done: list[Reminder]


class WhenText(Model):
    text: str = Field(max_length=120)


class ParsedWhen(Model):
    ok: bool
    due_at: str | None = None
    notes: list[str] = Field(default_factory=list)
    error: str | None = None


class ReminderCreate(Model):
    kind: ReminderKind = "reminder"
    title: str = Field(min_length=1, max_length=200)
    #: The instant the owner confirmed, with its UTC offset.
    due_at: str = Field(max_length=40)
    phrase: str = Field("", max_length=120)


class ReminderPatch(Model):
    kind: ReminderKind | None = None
    title: str | None = Field(None, min_length=1, max_length=200)
    due_at: str | None = Field(None, max_length=40)
    phrase: str | None = Field(None, max_length=120)


class Snooze(Model):
    minutes: int = Field(ge=1, le=7 * 24 * 60)


class ReminderChange(Model):
    """Pushed when the list changes; the client reads it again."""

    id: str


#: Types that travel only over the WebSocket; added to the OpenAPI components for the client.
class ChatDelta(Model):
    session_id: str
    live_id: str
    kind: Literal["start", "delta", "tool", "complete", "error"]
    text: str = ""
    tool: ToolCall | None = None


class AlertData(Model):
    level: Literal["info", "alert", "alarm"]
    text: str
    ts: str


class QueueItem(Model):
    #: A fixed label for the work. Never any of its text.
    kind: str
    priority: Literal["now", "soon", "later"]
    #: When it started, or for waiting work, when it joined the queue.
    since: str


class QueueLane(Model):
    """One server's queue. ``waiting`` is in class order, then arrival."""

    name: str
    slots: int
    running: list[QueueItem]
    waiting: list[QueueItem]


class ComputeQueueData(Model):
    lanes: list[QueueLane]


class WsServerMessage(Model):
    type: Literal[
        "hello",
        "snapshot",
        "widget",
        "sleep",
        "agent",
        "chat",
        "debrief",
        "alert",
        "reminders",
        "queue",
        "pi",
        "pages",
        "pong",
    ]
    seq: int
    data: Any = None


class WsClientMessage(Model):
    type: Literal["ping", "watch_chat", "unwatch_chat", "activity"]
    session_id: str | None = None
    kind: str | None = None


WS_MODELS: list[type[BaseModel]] = [
    WsServerMessage,
    WsClientMessage,
    ChatDelta,
    AlertData,
    AgentEvent,
    EventsData,
    TasksData,
    ShoppingData,
    ApprovalsData,
    QuestionsData,
    AgentData,
    ReadinessData,
    WeatherData,
    MoneySnapshot,
    SystemData,
    ActivityData,
    SleepState,
    ReminderChange,
    PagesChanged,
]


# ── the owner's devices and logins ────────────────────────────────────────────

#: One line of the owner's text.
MachineText = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=200, pattern=r"^[^\r\n]*$")
]
#: A host name or IP address: no scheme, user, port or path.
MachineAddress = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, max_length=253, pattern=r"^[A-Za-z0-9][A-Za-z0-9.:_-]*$"
    ),
]
MachineKind = Literal[
    "router",
    "switch",
    "access_point",
    "server",
    "computer",
    "phone",
    "tablet",
    "tv",
    "display",
    "other",
]
#: A short name the owner gives a device, network or what runs on a device.
MachineName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=60, pattern=r"^[^\r\n]*$"),
]
#: Core's id for a device or network, or ``internet`` for where the internet comes in.
MachineRef = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=40, pattern=r"^[a-z0-9-]*$")
]
INTERNET = "internet"


def _subnet(value: str) -> str:
    if not value:
        return value
    try:
        return str(ipaddress.ip_network(value, strict=False))
    except ValueError as error:
        raise ValueError("a subnet is written like 192.168.1.0/24") from error


LinkMedium = Literal["cable", "wifi", "vpn"]
#: The negotiated speed of a cable. Empty when not known, or not a cable.
LinkSpeed = Literal["", "100M", "1G", "2.5G", "5G", "10G", "25G"]


class MachineUplink(Model):
    """What a device is plugged into, or reaches over Wi-Fi or a VPN."""

    #: Another device's id, or ``internet`` for the modem or router the internet comes in on.
    to: Annotated[MachineRef, StringConstraints(min_length=1)]
    medium: LinkMedium = "cable"
    speed: LinkSpeed = ""


class MachinePart(Model):
    """A piece of a device's hardware: ``64 GB DDR4``, with ``ECC`` as its note."""

    kind: Literal["cpu", "memory", "gpu", "network", "storage", "other"] = "other"
    name: MachineName
    note: MachineText = ""


class MachineItem(Model):
    """Something that runs or is kept on a device."""

    kind: Literal["app", "vm", "container", "pool", "share"] = "app"
    name: MachineName
    #: Where it answers, written as the owner likes: ``192.168.1.20``, ``:8096``. No spaces.
    address: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=100, pattern=r"^\S*$")
    ] = ""
    note: MachineText = ""


class LocalNetworkIn(Model):
    """One of the owner's networks: the LAN, or a VLAN. Empty ``id`` for a new one."""

    id: MachineRef = ""
    name: Annotated[MachineName, StringConstraints(max_length=40)]
    subnet: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=50), AfterValidator(_subnet)
    ] = ""
    vlan: int | None = Field(default=None, ge=1, le=4094)
    note: MachineText = ""


class LocalNetwork(LocalNetworkIn):
    id: Annotated[MachineRef, StringConstraints(min_length=1)]


class LocalNetworksIn(Model):
    networks: list[LocalNetworkIn] = Field(default_factory=list, max_length=16)


class LocalNetworks(Model):
    networks: list[LocalNetwork]


class MachineLogin(Model):
    """How to sign in to a device. Says where the key or password is kept, never what it is."""

    user: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=64, pattern=r"^[^\s:@/]+$")
    ]
    port: int = Field(22, ge=1, le=65535)
    method: Literal["key", "password", "other"] = "key"
    kept_at: MachineText = ""
    note: MachineText = ""
    #: Whether Sunny may use this login. Otherwise it is only told that it exists.
    sunny: bool = False


class MachineIn(Model):
    name: MachineName
    kind: MachineKind = "computer"
    addresses: list[MachineAddress] = Field(min_length=1, max_length=6)
    note: MachineText = ""
    logins: list[MachineLogin] = Field(default_factory=list, max_length=12)
    #: The maker and model, or "Custom build".
    model: MachineText = ""
    #: The operating system and its version.
    os: MachineText = ""
    #: The id of the network it sits on, from the owner's networks.
    network: MachineRef = ""
    uplink: MachineUplink | None = None
    #: Sunny OS core runs on this device. At most one device says so.
    core: bool = False
    hardware: list[MachinePart] = Field(default_factory=list, max_length=12)
    items: list[MachineItem] = Field(default_factory=list, max_length=40)


class Machine(MachineIn):
    id: str


class MachineShare(Model):
    """Whether Sunny has the list as it is now."""

    state: Literal["empty", "waiting", "sent", "failed"]
    sent_at: str | None = None
    error: str = ""


class MachineList(Model):
    machines: list[Machine]
    networks: list[LocalNetwork] = Field(default_factory=list)
    share: MachineShare


class MachineImportIn(Model):
    text: str = Field(min_length=1, max_length=40_000)


class MachineImport(Model):
    added: list[str]
    updated: list[str]
