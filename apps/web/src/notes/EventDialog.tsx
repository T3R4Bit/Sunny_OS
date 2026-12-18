/** Adding or changing one of Sunny's own events. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Dialog, ErrorState, Skeleton } from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, report } from "../lib/core";
import { navigate } from "../lib/router";
import { addMinutes, eventClock, eventMinutes, longDay } from "./calendar";
import { pageHref } from "./model";

type EventIn = Schemas["EventIn"];
type EventDetail = Schemas["EventDetail"];

const REPEATS: { value: EventIn["repeat"]; label: string }[] = [
  { value: "", label: "Does not repeat" },
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Monday to Friday" },
  { value: "weekly", label: "Every week" },
  { value: "every 2 weeks", label: "Every 2 weeks" },
  { value: "monthly", label: "Every month" },
  { value: "yearly", label: "Every year" },
];

/** When and where an event is, in one line. */
export function eventLine(event: EventDetail): string {
  const day = event.start.slice(0, 10);
  const last = event.end?.slice(0, 10) ?? day;
  const timed = event.start.length > 10;
  let when = longDay(day);
  if (timed) {
    const end = event.end ?? addMinutes(event.start, 60);
    when += `, ${eventClock(event.start)} to ${last === day ? "" : `${longDay(last)}, `}${eventClock(end)}`;
  } else if (last !== day) {
    when += ` to ${longDay(last)}`;
  }
  const repeat = REPEATS.find((r) => r.value && r.value === event.repeat)?.label.toLowerCase();
  return [when, repeat, event.location].filter(Boolean).join(" · ");
}

/** Give ``page`` to change an event, or ``start`` to add one. */
export function EventDialog({
  page,
  start,
  day,
  onClose,
}: {
  page?: string;
  start?: string;
  /** The day that was clicked, for leaving one day out of an event that repeats. */
  day?: string;
  onClose: () => void;
}) {
  const [event, setEvent] = useState<EventIn | null>(
    start
      ? { title: "", start, end: addMinutes(start, 60), location: "", repeat: "", until: null }
      : null,
  );
  const [error, setError] = useState("");
  useEffect(() => {
    if (!page) return;
    unwrap(api.GET("/api/calendar/event", { params: { query: { page } } }))
      .then(({ page: _, ...found }) => setEvent(found))
      .catch((reason: Error) => setError(reason.message));
  }, [page]);

  return (
    <Dialog title={page ? "Change event" : "New event"} onClose={onClose}>
      {error ? (
        <ErrorState title="This event cannot be read.">{error}</ErrorState>
      ) : event ? (
        <EventForm page={page} day={day} first={event} onClose={onClose} />
      ) : (
        <Skeleton lines={5} />
      )}
    </Dialog>
  );
}

function EventForm({
  page,
  day,
  first,
  onClose,
}: {
  page: string | undefined;
  day: string | undefined;
  first: EventIn;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(first.title);
  const [timed, setTimed] = useState(first.start.length > 10);
  const [from, setFrom] = useState(first.start.slice(0, 10));
  const [at, setAt] = useState(first.start.slice(11) || "09:00");
  const [to, setTo] = useState(first.end?.slice(0, 10) ?? first.start.slice(0, 10));
  const [until, setUntil] = useState(
    first.end?.slice(11) || addMinutes(`${from}T${at}`, 60).slice(11),
  );
  const [where, setWhere] = useState(first.location ?? "");
  const [repeat, setRepeat] = useState(first.repeat ?? "");
  const [last, setLast] = useState(first.until ?? "");
  const [busy, setBusy] = useState(false);

  /** Moving the start keeps the length. */
  const start = (nextDay: string, nextAt: string) => {
    if (!nextDay || !nextAt) return;
    const days = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
    const length = days * 1440 + eventMinutes(`${to}T${until}`) - eventMinutes(`${from}T${at}`);
    const end = addMinutes(`${nextDay}T${nextAt}`, Math.max(0, length));
    setFrom(nextDay);
    setAt(nextAt);
    setTo(end.slice(0, 10));
    setUntil(end.slice(11));
  };

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
      onClose();
    } catch (error) {
      report(error);
      setBusy(false);
    }
  };
  const body: EventIn = {
    title,
    start: timed ? `${from}T${at}` : from,
    end: timed ? `${to}T${until}` : to === from ? null : to,
    location: where,
    repeat,
    until: repeat && last ? last : null,
  };

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() =>
          page
            ? unwrap(api.PUT("/api/calendar/event", { body: { ...body, page } }))
            : unwrap(api.POST("/api/calendar/event", { body })),
        );
      }}
    >
      <label className="field">
        Name
        <input
          type="text"
          data-autofocus
          maxLength={100}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="check">
        <input type="checkbox" checked={!timed} onChange={(e) => setTimed(!e.target.checked)} />
        <span>All day</span>
      </label>
      <div className="row wrap">
        <label className="field">
          Starts
          <input type="date" required value={from} onChange={(e) => start(e.target.value, at)} />
        </label>
        {timed && (
          <label className="field">
            At
            <input type="time" required value={at} onChange={(e) => start(from, e.target.value)} />
          </label>
        )}
        <label className="field">
          Ends
          <input
            type="date"
            required
            min={from}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        {timed && (
          <label className="field">
            At
            <input
              type="time"
              required
              aria-label="End time"
              value={until}
              onChange={(e) => setUntil(e.target.value)}
            />
          </label>
        )}
      </div>
      <label className="field">
        Where
        <input
          type="text"
          maxLength={200}
          value={where}
          onChange={(e) => setWhere(e.target.value)}
        />
      </label>
      <div className="row wrap">
        <label className="field">
          Repeats
          <select
            value={repeat}
            onChange={(e) => setRepeat(e.target.value as NonNullable<EventIn["repeat"]>)}
          >
            {REPEATS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        {repeat && (
          <label className="field">
            Until (optional)
            <input type="date" min={from} value={last} onChange={(e) => setLast(e.target.value)} />
          </label>
        )}
      </div>
      <div className="actions">
        <Button type="submit" tone="primary" busy={busy} disabled={!title.trim()}>
          {page ? "Save" : "Add"}
        </Button>
        {page && (
          <>
            <Button
              onClick={() => {
                onClose();
                navigate(pageHref(page));
              }}
            >
              Open notes
            </Button>
            {first.repeat && day && (
              <Button
                disabled={busy}
                onClick={() =>
                  void run(() => unwrap(api.POST("/api/calendar/skip", { body: { page, day } })))
                }
              >
                Skip this day
              </Button>
            )}
            <Button
              tone="danger"
              disabled={busy}
              onClick={() =>
                void run(() => unwrap(api.POST("/api/pages/trash", { body: { path: page } })))
              }
            >
              Move to trash
            </Button>
          </>
        )}
        <Button tone="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
