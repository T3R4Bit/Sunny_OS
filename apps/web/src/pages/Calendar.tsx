/** Sunny's own calendar, with linked calendars and due to-dos beside it. */
import { type Schemas, unwrap } from "@sunny-os/api";
import {
  Button,
  Confirm,
  Dialog,
  Empty,
  ErrorState,
  Segmented,
  Skeleton,
  weekday,
} from "@sunny-os/ui";
import { useEffect, useRef, useState } from "react";
import { api, notify, report, useApp, useScope } from "../lib/core";
import { useMedia, useNow, useResource } from "../lib/hooks";
import { useHotkeys } from "../lib/hotkeys";
import { desktopCredentials, isDesktop } from "../lib/platform";
import { Link, navigate, useLocation } from "../lib/router";
import {
  addDays,
  addMinutes,
  addMonths,
  type CalendarEvent,
  type CalendarView,
  dayOf,
  daysFrom,
  eventClock,
  eventDay,
  longDay,
  monthName,
  nextHour,
  onDay,
  placeDay,
  range,
} from "../notes/calendar";
import { EventDialog } from "../notes/EventDialog";
import { pageHref } from "../notes/model";

type Task = Schemas["TaskItem"];

const VIEWS: { value: CalendarView; label: string }[] = [
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "list", label: "List" },
];
const HOUR = 44;

export default function Calendar() {
  const { query } = useLocation();
  const phone = useMedia("(max-width: 760px)");
  const writable = useScope("chat");
  const admin = useScope("admin");
  const revision = useApp((s) => s.pages.revision);
  const tasks = useApp((s) => s.widgets.tasks);
  const now = new Date(useNow(60_000));
  const today = dayOf(now);
  const [view, setView] = useState<CalendarView>(() => {
    const kept = localStorage.getItem("sunny.calendar");
    return VIEWS.some((v) => v.value === kept) ? (kept as CalendarView) : phone ? "list" : "week";
  });
  const [day, setDay] = useState(today);
  const [dialog, setDialog] = useState<{ page?: string; start?: string; day?: string } | null>(
    null,
  );
  const [feed, setFeed] = useState(false);
  const shown = range(view, day);
  const data = useResource(
    () =>
      unwrap(
        api.GET("/api/calendar", { params: { query: { start: shown.start, days: shown.days } } }),
      ),
    `${shown.start}:${shown.days}`,
  );

  const { reload } = data;
  // biome-ignore lint/correctness/useExhaustiveDependencies: changed events and to-dos are read again
  useEffect(reload, [revision, tasks, reload]);

  const add = (start = nextHour(day, new Date())) => writable && setDialog({ start });
  const asked = query.get("new");
  // biome-ignore lint/correctness/useExhaustiveDependencies: the command palette asks once
  useEffect(() => {
    if (asked === null) return;
    navigate("/calendar", true);
    add();
  }, [asked]);

  const step = (by: number) =>
    setDay(
      view === "month" ? addMonths(day, by) : addDays(day, by * (view === "week" ? 7 : shown.days)),
    );
  useHotkeys({ "[": () => step(-1), "]": () => step(1) });
  useHotkeys({ n: () => add() }, writable);

  const open = (event: CalendarEvent, on: string) => {
    if (event.page) setDialog({ page: event.page, day: on });
    else notify(`${event.title} is in a linked calendar. Change it there.`);
  };
  const days = daysFrom(shown.start, shown.days);
  const parts: ViewProps = {
    days,
    today,
    events: data.data?.events ?? [],
    todos: data.data?.todos ?? [],
    onOpen: open,
    onAdd: add,
  };

  return (
    <div className="page full calendar">
      <header className="page-head">
        <h1>Calendar</h1>
        <div className="row wrap">
          <span className="strong">
            {view === "list" ? `From ${longDay(day)}` : monthName(day)}
          </span>
          <Button size="sm" aria-label="Earlier" onClick={() => step(-1)}>
            ‹
          </Button>
          <Button size="sm" onClick={() => setDay(today)}>
            Today
          </Button>
          <Button size="sm" aria-label="Later" onClick={() => step(1)}>
            ›
          </Button>
          <Segmented
            label="View"
            value={view}
            options={VIEWS}
            onChange={(next) => {
              localStorage.setItem("sunny.calendar", next);
              setView(next);
            }}
          />
          {admin && <Button onClick={() => setFeed(true)}>On your phone</Button>}
          {writable && (
            <Button tone="primary" onClick={() => add()}>
              New event
            </Button>
          )}
        </div>
      </header>
      {data.data?.problem && (
        <ErrorState title="A linked calendar did not answer." onRetry={reload}>
          Some events may be missing.
        </ErrorState>
      )}
      {data.error && !data.data ? (
        <ErrorState onRetry={reload}>{data.error}</ErrorState>
      ) : !data.data ? (
        <Skeleton lines={8} />
      ) : view === "week" ? (
        <Week {...parts} now={now} />
      ) : view === "month" ? (
        <Month {...parts} month={day.slice(0, 7)} />
      ) : (
        <List {...parts} />
      )}
      {dialog && <EventDialog {...dialog} onClose={() => setDialog(null)} />}
      {feed && <Feed onClose={() => setFeed(false)} />}
    </div>
  );
}

interface ViewProps {
  days: string[];
  today: string;
  events: CalendarEvent[];
  todos: Task[];
  onOpen: (event: CalendarEvent, day: string) => void;
  onAdd: (start?: string) => void;
}

function Chip({
  event,
  day,
  onOpen,
}: {
  event: CalendarEvent;
  day: string;
  onOpen: ViewProps["onOpen"];
}) {
  return (
    <button
      type="button"
      className="chip"
      data-source={event.source}
      onClick={(click) => {
        click.stopPropagation();
        onOpen(event, day);
      }}
    >
      {!event.all_day && <span className="mono">{eventClock(event.start)}</span>}
      <span className="truncate">{event.title}</span>
    </button>
  );
}

const DueChip = ({ task }: { task: Task }) => (
  <Link to={task.project ? pageHref(task.project) : "/todos"} className="chip" data-source="todo">
    <span className="truncate">{task.title}</span>
  </Link>
);

function Week({ days, today, events, todos, onOpen, onAdd, now }: ViewProps & { now: Date }) {
  const body = useRef<HTMLDivElement>(null);
  // Opens on the working day rather than at midnight.
  useEffect(() => {
    body.current?.scrollTo({ top: 7 * HOUR });
  }, []);
  const minutes = now.getHours() * 60 + now.getMinutes();
  return (
    <div className="week" ref={body}>
      <div className="week-head">
        <span />
        {days.map((day) => (
          <div key={day} className="week-day" data-today={day === today || undefined}>
            <span className="label">{weekday(day)}</span>
            <span className="strong">{+day.slice(8)}</span>
            {events
              .filter((e) => e.all_day && onDay(e, day))
              .map((e) => (
                <Chip key={e.id} event={e} day={day} onOpen={onOpen} />
              ))}
            {todos
              .filter((t) => t.due === day)
              .map((t) => (
                <DueChip key={t.id} task={t} />
              ))}
          </div>
        ))}
      </div>
      <div className="week-body">
        <div className="week-hours">
          {Array.from({ length: 24 }, (_, hour) => (
            <span key={hour} className="mono" style={{ height: HOUR }}>
              {hour
                ? eventClock(`2000-01-01T${String(hour).padStart(2, "0")}:00`).replace(":00", "")
                : ""}
            </span>
          ))}
        </div>
        {days.map((day) => (
          <div
            key={day}
            className="week-column"
            data-today={day === today || undefined}
            style={{ height: 24 * HOUR }}
            onClick={(event) => {
              if (event.target !== event.currentTarget) return;
              const at = event.clientY - event.currentTarget.getBoundingClientRect().top;
              // To the half hour that was clicked.
              onAdd(addMinutes(`${day}T00:00`, Math.min(47, Math.floor(at / (HOUR / 2))) * 30));
            }}
          >
            {placeDay(events, day).map((p) => (
              <button
                key={p.event.id}
                type="button"
                className="week-event"
                data-source={p.event.source}
                style={{
                  top: (p.from / 60) * HOUR,
                  height: Math.max(18, ((p.to - p.from) / 60) * HOUR - 2),
                  left: `${(p.column / p.columns) * 100}%`,
                  width: `calc(${100 / p.columns}% - 2px)`,
                }}
                onClick={() => onOpen(p.event, day)}
              >
                <span className="truncate">{p.event.title}</span>
                <span className="caption truncate">
                  {eventClock(p.event.start)}
                  {p.event.location ? ` · ${p.event.location}` : ""}
                </span>
              </button>
            ))}
            {day === today && <span className="week-now" style={{ top: (minutes / 60) * HOUR }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function Month({
  days,
  today,
  events,
  todos,
  onOpen,
  onAdd,
  month,
}: ViewProps & { month: string }) {
  return (
    <div className="month" data-weeks={days.length / 7}>
      {days.slice(0, 7).map((day) => (
        <span key={day} className="label month-name">
          {weekday(day)}
        </span>
      ))}
      {days.map((day) => {
        const here = events.filter((e) => onDay(e, day));
        const due = todos.filter((t) => t.due === day);
        const room = 4 - Math.min(due.length, 2);
        return (
          <div
            key={day}
            className="month-day"
            data-today={day === today || undefined}
            data-outside={!day.startsWith(month) || undefined}
            onClick={(event) => event.target === event.currentTarget && onAdd(`${day}T09:00`)}
          >
            <span className="mono">{+day.slice(8)}</span>
            {here.slice(0, room).map((e) => (
              <Chip key={e.id} event={e} day={day} onOpen={onOpen} />
            ))}
            {due.slice(0, 2).map((t) => (
              <DueChip key={t.id} task={t} />
            ))}
            {here.length > room && <span className="caption">{here.length - room} more</span>}
          </div>
        );
      })}
    </div>
  );
}

function List({ days, today, events, todos, onOpen }: ViewProps) {
  const filled = days.filter(
    (day) => events.some((e) => onDay(e, day)) || todos.some((t) => t.due === day),
  );
  if (!filled.length) return <Empty>Nothing in the next 30 days.</Empty>;
  return (
    <div className="agenda scroll">
      {filled.map((day) => (
        <section key={day}>
          <h2 className="label">{day === today ? "Today" : longDay(day)}</h2>
          {events
            .filter((e) => onDay(e, day))
            .map((e) => (
              <button
                type="button"
                key={e.id}
                className="agenda-row"
                data-source={e.source}
                onClick={() => onOpen(e, day)}
              >
                <span className="mono">
                  {e.all_day || eventDay(e.start) < day ? "All day" : eventClock(e.start)}
                </span>
                <span className="grow">
                  {e.title}
                  {e.location && <span className="caption"> {e.location}</span>}
                </span>
              </button>
            ))}
          {todos
            .filter((t) => t.due === day)
            .map((t) => (
              <Link
                key={t.id}
                to={t.project ? pageHref(t.project) : "/todos"}
                className="agenda-row"
                data-source="todo"
              >
                <span className="mono">Due</span>
                <span className="grow">{t.title}</span>
              </Link>
            ))}
        </section>
      ))}
    </div>
  );
}

/** The private address that puts Sunny's events in the iPhone's own calendar. */
function Feed({ onClose }: { onClose: () => void }) {
  const feed = useResource(() => unwrap(api.GET("/api/calendar/feed")), "feed");
  const [replacing, setReplacing] = useState(false);
  const make = async () => {
    try {
      feed.set(await unwrap(api.POST("/api/calendar/feed")));
      setReplacing(false);
    } catch (error) {
      report(error);
    }
  };
  // The desktop app's own pages do not come from core, so its address is asked for.
  const [base, setBase] = useState(isDesktop ? "" : location.origin);
  useEffect(() => {
    if (isDesktop) void desktopCredentials().then(({ url }) => setBase(url));
  }, []);
  const path = feed.data?.path;
  const address = path && base ? new URL(path, base).href : "";
  return (
    <Dialog title="Sunny's calendar on your phone" onClose={onClose}>
      <p>
        Your phone's own calendar can show Sunny's events by subscribing to a private address. It
        reads them only while Tailscale is connected. Changes are made here, not on the phone.
      </p>
      {feed.error && <ErrorState>{feed.error}</ErrorState>}
      {address ? (
        <>
          <label className="field">
            Address
            <input type="text" readOnly value={address} onFocus={(e) => e.target.select()} />
            <span className="field-hint">Anyone on your tailnet with it can read your events.</span>
          </label>
          <p className="caption">
            On the iPhone: Calendar, Calendars, Add Calendar, Add Subscription Calendar, then paste
            it.
          </p>
        </>
      ) : null}
      <div className="actions">
        {address ? (
          <>
            <Button
              tone="primary"
              onClick={() =>
                navigator.clipboard
                  ?.writeText(address)
                  .then(() => notify("Copied."))
                  .catch(() => notify("Select the address and copy it.", "error"))
              }
            >
              Copy
            </Button>
            <Button onClick={() => setReplacing(true)}>New address</Button>
            <Button
              tone="danger"
              onClick={async () => {
                try {
                  await unwrap(api.DELETE("/api/calendar/feed"));
                  feed.set({ path: null });
                } catch (error) {
                  report(error);
                }
              }}
            >
              Turn off
            </Button>
          </>
        ) : (
          feed.data && (
            <Button tone="primary" onClick={make}>
              Make the address
            </Button>
          )
        )}
        <Button tone="ghost" onClick={onClose}>
          Close
        </Button>
      </div>
      {replacing && (
        <Confirm
          title="Make a new address?"
          confirm="Make a new one"
          onConfirm={make}
          onClose={() => setReplacing(false)}
        >
          <p>The old address stops working, and the phone has to subscribe again.</p>
        </Confirm>
      )}
    </Dialog>
  );
}
