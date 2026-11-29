/** Alarms and reminders. A typed time is shown as core read it before anything is saved. */
import { type Reminder, type ReminderList, type Schemas, unwrap } from "@sunny-os/api";
import { Button, Dialog, Empty, Panel, Segmented, Skeleton, Tag } from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, report, useApp, useScope } from "../lib/core";
import { useNow, useResource } from "../lib/hooks";
import { dayTime, until } from "./when";

type Kind = Reminder["kind"];
type Parsed = Schemas["ParsedWhen"];

const KINDS: { value: Kind; label: string }[] = [
  { value: "reminder", label: "Reminder" },
  { value: "alarm", label: "Alarm" },
];
/** Wait for a pause in typing before asking core to read the time. */
const PARSE_DELAY = 250;

const path = (id: string) => ({ params: { path: { reminder_id: id } } });

/** What core makes of the typed time. Null while there is nothing current to show. */
function useParsed(text: string): Parsed | null {
  const [result, setResult] = useState<{ text: string; parsed: Parsed } | null>(null);
  useEffect(() => {
    if (!text.trim()) return;
    let live = true;
    const timer = setTimeout(() => {
      unwrap(api.POST("/api/reminders/parse", { body: { text } }))
        .then((parsed) => live && setResult({ text, parsed }))
        .catch(report);
    }, PARSE_DELAY);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [text]);
  // An answer for older text must never be confirmed.
  return result && result.text === text ? result.parsed : null;
}

function Editor({
  existing,
  timeZone,
  onSaved,
  onCancel,
}: {
  existing?: Reminder;
  /** Core's zone, from the list. A time that cannot be shown cannot be confirmed. */
  timeZone: string | undefined;
  onSaved: () => void;
  onCancel?: () => void;
}) {
  const [kind, setKind] = useState<Kind>(existing?.kind ?? "reminder");
  const [title, setTitle] = useState(existing?.title ?? "");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);
  const parsed = useParsed(text);
  const now = useNow(15_000);
  const due = parsed?.ok ? parsed.due_at : null;
  // An edit may leave the time alone; a new entry needs a confirmed one.
  const ready = !!title.trim() && (text.trim() ? !!due && !!timeZone : !!existing);

  const save = async () => {
    setSaving(true);
    try {
      if (existing) {
        const time = due ? { due_at: due, phrase: text.trim() } : {};
        await unwrap(
          api.PATCH("/api/reminders/{reminder_id}", {
            ...path(existing.id),
            body: { kind, title, ...time },
          }),
        );
      } else {
        await unwrap(
          api.POST("/api/reminders", {
            body: { kind, title, due_at: due!, phrase: text.trim() },
          }),
        );
        setTitle("");
        setText("");
      }
      onSaved();
    } catch (error) {
      report(error);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        if (ready && !saving) void save();
      }}
    >
      <Segmented label="Kind" value={kind} options={KINDS} onChange={setKind} />
      <label className="stack">
        What
        <input
          type="text"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="stack">
        When
        <input
          type="text"
          value={text}
          maxLength={120}
          placeholder={
            existing ? "Leave empty to keep the time" : "tomorrow at 7, or in 20 minutes"
          }
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="parsed" role="status" aria-label="Time as read">
        {due && timeZone && (
          <>
            <div className="headline">{dayTime(due, timeZone, now)}</div>
            <div className="mono faint">{until(due, now)}</div>
            {parsed?.notes?.map((note) => (
              <p key={note} className="faint">
                {note}
              </p>
            ))}
          </>
        )}
        {parsed && !parsed.ok && <p className="tone-alert tinted">{parsed.error}</p>}
        {existing && timeZone && !text.trim() && (
          <p className="faint">Stays {dayTime(existing.due_at, timeZone, now)}.</p>
        )}
      </div>
      <p className="faint">
        {kind === "alarm"
          ? "An alarm goes out when due, even while sleeping."
          : "While sleeping, a reminder waits until you wake."}
      </p>
      <div className="row">
        <Button type="submit" tone="action" disabled={!ready || saving}>
          {text.trim() || !existing ? "Confirm and save" : "Save"}
        </Button>
        {onCancel && <Button onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}

function Row({
  item,
  timeZone,
  writable,
  now,
  onEdit,
  onDelete,
  act,
}: {
  item: Reminder;
  timeZone: string;
  writable: boolean;
  now: number;
  onEdit: () => void;
  onDelete: () => void;
  act: (work: () => Promise<unknown>) => void;
}) {
  const done = item.status === "done";
  const ringing = item.status === "fired";
  const snooze = (minutes: number) =>
    act(() =>
      unwrap(
        api.POST("/api/reminders/{reminder_id}/snooze", { ...path(item.id), body: { minutes } }),
      ),
    );
  return (
    <li className="reminder" data-reminder={item.status}>
      <div className="grow">
        <div className="row">
          <Tag tone={item.kind === "alarm" ? "alert" : "neutral"}>{item.kind}</Tag>
          <span className={done ? "done" : undefined}>{item.title}</span>
        </div>
        <div className="mono faint">
          {dayTime(item.due_at, timeZone, now)}
          {!done && ` · ${until(item.due_at, now)}`}
        </div>
      </div>
      {writable && (
        <div className="row wrap">
          {!done && (
            <>
              <Button onClick={() => snooze(10)}>Snooze 10 min</Button>
              {ringing && <Button onClick={() => snooze(60)}>Snooze 1 hour</Button>}
              <Button
                tone={ringing ? "action" : "default"}
                onClick={() =>
                  act(() =>
                    unwrap(api.POST("/api/reminders/{reminder_id}/complete", path(item.id))),
                  )
                }
              >
                Done
              </Button>
            </>
          )}
          <Button onClick={onEdit}>Edit</Button>
          <Button tone="ghost" onClick={onDelete}>
            Delete
          </Button>
        </div>
      )}
    </li>
  );
}

export default function Alarms() {
  const writable = useScope("chat");
  const revision = useApp((s) => s.reminderRevision);
  const sleeping = useApp((s) => s.sleep?.state === "sleeping");
  const list = useResource<ReminderList>(() => unwrap(api.GET("/api/reminders")), "reminders");
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [deleting, setDeleting] = useState<Reminder | null>(null);
  const now = useNow(15_000);
  const timeZone = list.data?.timezone;
  const { reload } = list;

  // Core says when the list changed; nothing here polls.
  useEffect(() => {
    if (revision) reload();
  }, [revision, reload]);

  const act = (work: () => Promise<unknown>) => void work().then(reload).catch(report);

  const section = (title: string, items: Reminder[], empty: string) => (
    <Panel title={title}>
      {items.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <ul className="list loose">
          {items.map((item) => (
            <Row
              key={item.id}
              item={item}
              timeZone={timeZone!}
              writable={writable}
              now={now}
              onEdit={() => setEditing(item)}
              onDelete={() => setDeleting(item)}
              act={act}
            />
          ))}
        </ul>
      )}
    </Panel>
  );

  return (
    <div className="page">
      <header className="page-head">
        <h1>Alarms</h1>
        {sleeping && <Tag tone="sunny">sleeping: reminders are held, alarms still go out</Tag>}
      </header>
      <div className="alarms">
        {writable && (
          <Panel title="New">
            <Editor timeZone={timeZone} onSaved={reload} />
          </Panel>
        )}
        <div className="stack alarm-lists">
          {list.error && <Empty>{list.error}</Empty>}
          {!list.data && !list.error && <Skeleton lines={8} />}
          {list.data && (
            <>
              {list.data.ringing.length > 0 && section("Due now", list.data.ringing, "")}
              {section("Upcoming", list.data.upcoming, "Nothing scheduled.")}
              {section("Done", list.data.done, "Nothing finished yet.")}
            </>
          )}
        </div>
      </div>
      {editing && (
        <Dialog title="Edit" onClose={() => setEditing(null)}>
          <Editor
            existing={editing}
            timeZone={timeZone}
            onSaved={() => {
              setEditing(null);
              reload();
            }}
            onCancel={() => setEditing(null)}
          />
        </Dialog>
      )}
      {deleting && (
        <Dialog title="Delete this?" onClose={() => setDeleting(null)}>
          <p>
            {deleting.title}, {dayTime(deleting.due_at, timeZone!, now)}
          </p>
          <div className="row">
            <Button
              tone="alert"
              onClick={() => {
                const id = deleting.id;
                setDeleting(null);
                act(() => unwrap(api.DELETE("/api/reminders/{reminder_id}", path(id))));
              }}
            >
              Delete
            </Button>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
