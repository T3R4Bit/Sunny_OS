"""The workspace: pages, their versions, and Sunny's own calendar.

None of these routes opts in to the kiosk. The store blocks on the disk, so it runs in a thread;
open clients are told about a change from the event loop afterwards.
"""

from __future__ import annotations

import asyncio
import base64
import mimetypes
import tempfile
from collections.abc import Callable
from datetime import date, datetime, time, timedelta
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from starlette.background import BackgroundTask

from ..adapters import SourceError, Unconfigured
from ..pages import database, notion
from ..pages import text as t
from ..pages.paths import PathRefused
from ..pages.store import OWNER, PageMissing, PageRefused
from ..reminders.phrase import spot
from ..schemas import (
    CalendarFeed,
    CalendarRange,
    Categories,
    ColumnRename,
    DatabaseData,
    DatabaseRowNew,
    DatabaseSave,
    EventChange,
    EventDetail,
    EventIn,
    EventSkip,
    FileData,
    FileNew,
    ImportResult,
    Line,
    LineRead,
    Ok,
    PageAt,
    PageDetail,
    PageHits,
    PageLink,
    PageList,
    PageMove,
    PageNew,
    PageProps,
    PageSave,
    PageSaved,
    PageVersions,
    PageVersionText,
    PropValue,
    TrashList,
    TrashRef,
)
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["workspace pages"])
read = require("read")
write = require("chat")
#: The longest stretch of calendar one request may ask for.
MAX_DAYS = 100
MAX_FILE = 20_000_000
#: The largest export that is taken in. Notion splits larger ones itself.
MAX_IMPORT = 5_000_000_000


async def stored[T](core: Core, work: Callable[[], T], *, changes: bool = False) -> T:
    """Runs work on the store, and turns its refusals into answers."""
    try:
        return await asyncio.to_thread(work)
    except PageMissing as error:
        raise HTTPException(404, "There is no such page.") from error
    except (PageRefused, PathRefused) as error:
        raise HTTPException(409, str(error)) from error
    finally:
        if changes:
            core.announce_pages()


# ── pages ─────────────────────────────────────────────────────────────────────


@router.get("/pages", response_model=PageList, dependencies=[Depends(read)])
async def pages(core: Core = Depends(get_core)) -> PageList:
    def work() -> PageList:
        return PageList(pages=core.pages.rows(), categories=core.pages.categories())

    return await stored(core, work)


@router.put("/pages/categories", response_model=PageList, dependencies=[Depends(write)])
async def set_categories(body: Categories, core: Core = Depends(get_core)) -> PageList:
    """Replaces the sidebar's sections: their names, their order and the pages in each."""

    def work() -> PageList:
        core.pages.set_categories((c.name, c.pages) for c in body.categories)
        return PageList(pages=core.pages.rows(), categories=core.pages.categories())

    return await stored(core, work, changes=True)


@router.get("/pages/item", response_model=PageDetail, dependencies=[Depends(read)])
async def page(path: str = Query(max_length=1200), core: Core = Depends(get_core)) -> PageDetail:
    return await stored(core, lambda: core.pages.page(path))


@router.post("/pages", response_model=PageDetail, dependencies=[Depends(write)])
async def create(body: PageNew, core: Core = Depends(get_core)) -> PageDetail:
    def work() -> PageDetail:
        store = core.pages
        text = store.from_template(body.template, OWNER) if body.template else body.text
        title = store.free_name(body.parent, body.title) if body.free else body.title
        page = store.create(body.parent, title, text, OWNER)
        if body.category and not page.parent:
            store.categorize(page.title, body.category)
            page.category = body.category
        return page

    return await stored(core, work, changes=True)


@router.put("/pages/item", response_model=PageSaved, dependencies=[Depends(write)])
async def save(body: PageSave, core: Core = Depends(get_core)) -> PageSaved:
    return await stored(
        core, lambda: core.pages.save(body.path, body.text, body.base, OWNER), changes=True
    )


def _tidy(value: PropValue | None) -> str | list[str] | None:
    """One line of text, or a list without gaps. Nothing left means the property goes."""
    if isinstance(value, list):
        return [found for v in value if (found := t.words(v))] or None
    return t.words(value) or None


@router.patch("/pages/item", response_model=PageSaved, dependencies=[Depends(write)])
async def set_props(body: PageProps, core: Core = Depends(get_core)) -> PageSaved:
    props: dict[str, t.Value] = {k: _tidy(v) for k, v in body.props.items()}
    return await stored(core, lambda: core.pages.set_props(body.path, props, OWNER), changes=True)


@router.post("/pages/move", response_model=PageAt, dependencies=[Depends(write)])
async def move(body: PageMove, core: Core = Depends(get_core)) -> PageAt:
    path = await stored(
        core,
        lambda: core.pages.move(body.path, body.parent, body.title, body.before, OWNER),
        changes=True,
    )
    await core.widgets.refresh("tasks")
    return PageAt(path=path)


@router.get("/pages/search", response_model=PageHits, dependencies=[Depends(read)])
async def search(q: str = Query(max_length=200), core: Core = Depends(get_core)) -> PageHits:
    return PageHits(hits=await stored(core, lambda: core.pages.search(q)))


@router.get("/pages/link", response_model=PageLink, dependencies=[Depends(read)])
async def link(
    target: str = Query(max_length=1200),
    source: str = Query("", max_length=1200),
    core: Core = Depends(get_core),
) -> PageLink:
    """The page a ``[[link]]`` means when it is written on ``source``."""
    return PageLink(path=await stored(core, lambda: core.pages.resolve(target, source)))


@router.get("/pages/versions", response_model=PageVersions, dependencies=[Depends(read)])
async def versions(
    path: str = Query(max_length=1200), core: Core = Depends(get_core)
) -> PageVersions:
    return PageVersions(versions=await stored(core, lambda: core.pages.versions(path)))


@router.get(
    "/pages/versions/{version_id}", response_model=PageVersionText, dependencies=[Depends(read)]
)
async def version(version_id: int, core: Core = Depends(get_core)) -> PageVersionText:
    return PageVersionText(text=await stored(core, lambda: core.pages.version_text(version_id)))


@router.post("/pages/trash", response_model=TrashRef, dependencies=[Depends(write)])
async def trash(body: PageAt, core: Core = Depends(get_core)) -> TrashRef:
    """Moves the page and everything inside it to the trash. Nothing is deleted."""
    return TrashRef(id=await stored(core, lambda: core.pages.trash(body.path), changes=True))


@router.get("/pages/trash", response_model=TrashList, dependencies=[Depends(read)])
async def trashed(core: Core = Depends(get_core)) -> TrashList:
    return TrashList(pages=await stored(core, core.pages.trashed))


@router.post("/pages/restore", response_model=PageAt, dependencies=[Depends(write)])
async def restore(body: TrashRef, core: Core = Depends(get_core)) -> PageAt:
    return PageAt(path=await stored(core, lambda: core.pages.restore(body.id), changes=True))


@router.post("/pages/capture", response_model=PageAt, dependencies=[Depends(write)])
async def capture(body: Line, core: Core = Depends(get_core)) -> PageAt:
    return PageAt(
        path=await stored(core, lambda: core.pages.capture(body.text, OWNER), changes=True)
    )


@router.post("/pages/duplicate", response_model=PageAt, dependencies=[Depends(write)])
async def duplicate(body: PageAt, core: Core = Depends(get_core)) -> PageAt:
    return PageAt(
        path=await stored(core, lambda: core.pages.duplicate(body.path, OWNER), changes=True)
    )


# ── files ─────────────────────────────────────────────────────────────────────

# As JSON, because the desktop app passes text between its window and core.


@router.post("/pages/file", response_model=PageAt, dependencies=[Depends(write)])
async def add_file(body: FileNew, core: Core = Depends(get_core)) -> PageAt:
    try:
        data = base64.b64decode(body.data, validate=True)
    except ValueError as error:
        raise HTTPException(422, "The file did not arrive whole.") from error
    return PageAt(path=await stored(core, lambda: core.pages.add_file(body.name, data)))


@router.get("/pages/file", response_model=FileData, dependencies=[Depends(read)])
async def get_file(
    target: str = Query(max_length=1200),
    source: str = Query("", max_length=1200),
    core: Core = Depends(get_core),
) -> FileData:
    def work() -> FileData:
        file = core.pages.file(target, source)
        if file.stat().st_size > MAX_FILE:
            raise PageRefused("That file is too large to show here.")
        kind = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        return FileData(
            name=file.name, type=kind, data=base64.b64encode(file.read_bytes()).decode()
        )

    return await stored(core, work)


@router.get("/pages/export", dependencies=[Depends(read)])
async def export(core: Core = Depends(get_core)) -> FileResponse:
    """The whole vault as a zip, in the same plain files."""
    with tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as out:
        await stored(core, lambda: core.pages.export(out))
    name = f"sunny-workspace-{core.clock.now():%Y-%m-%d}.zip"
    return FileResponse(
        out.name,
        filename=name,
        media_type="application/zip",
        background=BackgroundTask(Path(out.name).unlink, missing_ok=True),
    )


@router.post("/pages/import", response_model=ImportResult, dependencies=[Depends(write)])
async def bring_in(
    request: Request,
    into: str = Query("", max_length=200),
    projects: bool = True,
    core: Core = Depends(get_core),
) -> ImportResult:
    """Takes a Notion export, sent as the zip itself. Pages it brought before are left alone."""
    with tempfile.NamedTemporaryFile(suffix=".zip", delete=False) as out:
        size = 0
        try:
            async for chunk in request.stream():
                size += len(chunk)
                if size > MAX_IMPORT:
                    raise HTTPException(413, "That file is over 5 GB.")
                await asyncio.to_thread(out.write, chunk)
        except BaseException:
            out.close()
            Path(out.name).unlink(missing_ok=True)
            raise
    try:
        return await stored(
            core,
            lambda: notion.bring_in(
                core.pages, Path(out.name), OWNER, into=into, projects=projects
            ),
            changes=True,
        )
    finally:
        Path(out.name).unlink(missing_ok=True)


# ── databases ─────────────────────────────────────────────────────────────────


@router.get("/pages/database", response_model=DatabaseData, dependencies=[Depends(read)])
async def read_database(
    path: str = Query(max_length=1200), core: Core = Depends(get_core)
) -> DatabaseData:
    return await stored(core, lambda: database.read(core.pages, path))


@router.put("/pages/database", response_model=DatabaseData, dependencies=[Depends(write)])
async def save_database(body: DatabaseSave, core: Core = Depends(get_core)) -> DatabaseData:
    """Sets the columns and views. With neither, the page gets a set to start from."""

    def work() -> DatabaseData:
        info = (
            database.STARTERS[body.starter]
            if body.starter
            else body.info
            if body.info.columns or body.info.views
            else database.STARTER
        )
        return database.read(core.pages, database.save(core.pages, body.path, info, OWNER))

    return await stored(core, work, changes=True)


@router.post("/pages/database/rename", response_model=DatabaseData, dependencies=[Depends(write)])
async def rename_column(body: ColumnRename, core: Core = Depends(get_core)) -> DatabaseData:
    def work() -> DatabaseData:
        database.rename_column(core.pages, body.path, body.old, body.new, OWNER)
        return database.read(core.pages, body.path)

    return await stored(core, work, changes=True)


@router.post("/pages/database/row", response_model=PageAt, dependencies=[Depends(write)])
async def add_row(body: DatabaseRowNew, core: Core = Depends(get_core)) -> PageAt:
    def work() -> str:
        return database.add_row(core.pages, body.path, body.title, body.props, body.text, OWNER)

    return PageAt(path=await stored(core, work, changes=True))


# ── calendar ──────────────────────────────────────────────────────────────────


@router.get("/calendar", response_model=CalendarRange, dependencies=[Depends(read)])
async def calendar(
    start: date, days: int = Query(7, ge=1, le=MAX_DAYS), core: Core = Depends(get_core)
) -> CalendarRange:
    """Events and due to-dos for some days. Sunny's own events show even when a link is down."""
    first = datetime.combine(start, time(0), core.clock.tz)
    end = datetime.combine(start + timedelta(days=days), time(0), core.clock.tz)
    events = await stored(core, lambda: core.own_calendar.events(first, end))
    problem = ""
    try:
        events += await core.calendar.events(first, end)
    except Unconfigured:
        pass
    except SourceError as error:
        problem = str(error)
    last = (start + timedelta(days=days - 1)).isoformat()
    todos = [
        task for task in core.tasks.open() if task.due and start.isoformat() <= task.due <= last
    ]
    events.sort(key=lambda e: (e.start, not e.all_day, e.title))
    return CalendarRange(events=events, todos=todos, problem=problem)


@router.post("/calendar/read", response_model=LineRead, dependencies=[Depends(write)])
async def read_line(body: Line, core: Core = Depends(get_core)) -> LineRead:
    """Finds the time in a typed line. Writes nothing."""
    found = spot(body.text[:300], core.clock.now())
    if not found:
        return LineRead(title=body.text)
    form = "%Y-%m-%dT%H:%M" if found.timed else "%Y-%m-%d"
    return LineRead(
        title=found.title,
        start=found.start.strftime(form),
        end=found.end.strftime(form) if found.end else None,
    )


@router.get("/calendar/event", response_model=EventDetail, dependencies=[Depends(read)])
async def event(page: str = Query(max_length=1200), core: Core = Depends(get_core)) -> EventDetail:
    return await stored(core, lambda: core.own_calendar.detail(page))


@router.post("/calendar/event", response_model=PageAt, dependencies=[Depends(write)])
async def add_event(body: EventIn, core: Core = Depends(get_core)) -> PageAt:
    path = await stored(core, lambda: core.own_calendar.add(body, OWNER), changes=True)
    return PageAt(path=path)


@router.put("/calendar/event", response_model=PageAt, dependencies=[Depends(write)])
async def change_event(body: EventChange, core: Core = Depends(get_core)) -> PageAt:
    path = await stored(
        core, lambda: core.own_calendar.change(body.page, body, OWNER), changes=True
    )
    return PageAt(path=path)


@router.post("/calendar/skip", response_model=Ok, dependencies=[Depends(write)])
async def skip_event(body: EventSkip, core: Core = Depends(get_core)) -> Ok:
    await stored(core, lambda: core.own_calendar.skip(body.page, body.day, OWNER), changes=True)
    return Ok()


def _feed_path(secret: str | None) -> CalendarFeed:
    return CalendarFeed(path=f"/api/calendar/feed/{secret}.ics" if secret else None)


# The address is a credential, so it needs what making any other key needs.


@router.get("/calendar/feed", response_model=CalendarFeed, dependencies=[Depends(require("admin"))])
async def feed_address(core: Core = Depends(get_core)) -> CalendarFeed:
    return _feed_path(core.own_calendar.feed_secret())


@router.post(
    "/calendar/feed", response_model=CalendarFeed, dependencies=[Depends(require("admin"))]
)
async def new_feed(core: Core = Depends(get_core)) -> CalendarFeed:
    """A new address. The one before it stops working."""
    return _feed_path(core.own_calendar.new_feed())


@router.delete("/calendar/feed", response_model=Ok, dependencies=[Depends(require("admin"))])
async def stop_feed(core: Core = Depends(get_core)) -> Ok:
    core.own_calendar.stop_feed()
    return Ok()


@router.get("/calendar/feed/{secret}.ics", include_in_schema=False)
async def feed(secret: str, core: Core = Depends(get_core)) -> Response:
    """Calendar apps cannot sign in, so the address itself is the key. Tailnet only, like all."""
    found = await stored(core, lambda: core.own_calendar.feed(secret[:100]))
    if found is None:
        raise HTTPException(404, "not found")
    return Response(found, media_type="text/calendar", headers={"Cache-Control": "no-store"})
