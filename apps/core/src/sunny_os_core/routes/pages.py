"""The workspace: pages, their versions, and Sunny's own calendar.

None of these routes opts in to the kiosk. The store blocks on the disk, so it runs in a thread;
open clients are told about a change from the event loop afterwards.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Response

from ..adapters import SourceError, Unconfigured
from ..pages.paths import PathRefused
from ..pages.store import PageMissing, PageRefused
from ..schemas import (
    CalendarFeed,
    CalendarRange,
    EventChange,
    EventDetail,
    EventIn,
    EventSkip,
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
    TrashList,
    TrashRef,
)
from .deps import Core, get_core, require

router = APIRouter(prefix="/api", tags=["workspace pages"])
read = require("read")
write = require("chat")
OWNER = "You"
#: The longest stretch of calendar one request may ask for.
MAX_DAYS = 100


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
    return PageList(pages=await stored(core, core.pages.rows))


@router.get("/pages/item", response_model=PageDetail, dependencies=[Depends(read)])
async def page(path: str = Query(max_length=1200), core: Core = Depends(get_core)) -> PageDetail:
    return await stored(core, lambda: core.pages.page(path))


@router.post("/pages", response_model=PageDetail, dependencies=[Depends(write)])
async def create(body: PageNew, core: Core = Depends(get_core)) -> PageDetail:
    return await stored(
        core,
        lambda: core.pages.create(body.parent, body.title, body.text, OWNER),
        changes=True,
    )


@router.put("/pages/item", response_model=PageSaved, dependencies=[Depends(write)])
async def save(body: PageSave, core: Core = Depends(get_core)) -> PageSaved:
    return await stored(
        core, lambda: core.pages.save(body.path, body.text, body.base, OWNER), changes=True
    )


@router.patch("/pages/item", response_model=PageSaved, dependencies=[Depends(write)])
async def set_props(body: PageProps, core: Core = Depends(get_core)) -> PageSaved:
    props: dict[str, str | list[str] | None] = {k: v or None for k, v in body.props.items()}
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
    todos = [t for t in core.tasks.open() if t.due and start.isoformat() <= t.due <= last]
    events.sort(key=lambda e: (e.start, not e.all_day, e.title))
    return CalendarRange(events=events, todos=todos, problem=problem)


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
