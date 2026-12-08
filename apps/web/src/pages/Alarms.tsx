/** Alarms and reminders. A typed time is shown as core read it before anything is saved. */
import { type Reminder, type ReminderList, type Schemas, unwrap } from "@sunny-os/api";
import {
  Button,
  Confirm,
  Dialog,
  Empty,
  ErrorState,
  Keys,
  Panel,
  Segmented,
  Skeleton,
  Tag,
} from "@sunny-os/ui";
import { type Ref, useEffect, useRef, useState } from "react";
import { api, report, useApp, useScope } from "../lib/core";
import { useNow, useResource } from "../lib/hooks";
import { useHotkeys } from "../lib/hotkeys";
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
  field,
  onSaved,
  onCancel,
}: {
  existing?: Reminder;
  /** Core's zone, from the list. A time that cannot be shown cannot be confirmed. */
  timeZone: string | undefined;
  field?: Ref<HTMLInputElement>;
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
  const failed = !!parsed && !parsed.ok;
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
      <label className="field">
        What
        <input
          ref={field}
          type="text"
          value={title}
          maxLength={200}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <label className="field">
        When
        <input
          type="text"
          value={text}
          maxLength={120}
          aria-invalid={failed || undefined}
          placeholder={
            existing ? "Leave empty to keep the time" : "tomorrow at 7, or in 20 minutes"
          }
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <div className="parsed stack tight" role="status" aria-label="Time as read">
        {due && timeZone && (
          <>
            <div className="headline">{dayTime(due, timeZone, now)}</div>
            <div className="caption mono">{until(due, now)}</div>
            {parsed?.notes?.map((note) => (
              <p key={note} className="caption">
                {note}
              </p>
            ))}
          </>
        )}
        {failed && <p className="tone-danger tinted">{parsed.error}</p>}
        {existing && timeZone && !text.trim() && (
          <p className="caption">Stays {dayTime(existing.due_at, timeZone, now)}.</p>
        )}
      </div>
      <p className="caption">
        {kind === "alarm"
          ? "An alarm goes out when due, even while sleeping."
          : "While sleeping, a reminder waits until you wake."}
      </p>
      <div className="actions">
        <Button type="submit" tone="primary" busy={saving} disabled={!ready}>
          {text.trim() || !existing ? "Confirm and save" : "Save"}
        </Button>
        {onCancel && (
          <Button tone="ghost" onClick={onCancel}>
            Cancel
          </Button>
        )}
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
  act: (work: () => Promise<unknown>) => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const done = item.status === "done";
  const ringing = item.status === "fired";
  const run = (name: string, work: () => Promise<unknown>) => {
    setBusy(name);
    void act(work).finally(() => setBusy(null));
  };
  const snooze = (minutes: number) =>
    run(`snooze${minutes}`, () =>
      unwrap(
        api.POST("/api/reminders/{reminder_id}/snooze", { ...path(item.id), body: { minutes } }),
      ),
    );
  return (
    <li className="reminder" data-reminder={item.status}>
      <div className="grow stack tight">
        <div className="row">
          <span className={done ? "done" : "strong"}>{item.title}</span>
          <Tag>{item.kind}</Tag>
        </div>
        <div className="caption mono">
          {dayTime(item.due_at, timeZone, now)}
          {!done && ` · ${until(item.due_at, now)}`}
        </div>
      </div>
      {writable && (
        <div className="row-actions">
          {!done && (
            <>
              <Button
                tone={ringing ? "primary" : "secondary"}
                size="sm"
                busy={busy === "done"}
                onClick={() =>
                  run("done", () =>
                    unwrap(api.POST("/api/reminders/{reminder_id}/complete", path(item.id))),
                  )
                }
              >
                Done
              </Button>
              <Button size="sm" busy={busy === "snooze10"} onClick={() => snooze(10)}>
                Snooze 10 min
              </Button>
              {ringing && (
                <Button size="sm" busy={busy === "snooze60"} onClick={() => snooze(60)}>
                  Snooze 1 hour
                </Button>
              )}
            </>
          )}
          <Button tone="ghost" size="sm" onClick={onEdit}>
            Edit
          </Button>
          <Button tone="ghost" size="sm" onClick={onDelete}>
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
  const field = useRef<HTMLInputElement>(null);
  const now = useNow(15_000);
  const timeZone = list.data?.timezone;
  const { reload } = list;
  useHotkeys({ n: () => field.current?.focus() }, writable);

  // Core says when the list changed; nothing here polls.
  useEffect(() => {
    if (revision) reload();
  }, [revision, reload]);

  const act = (work: () => Promise<unknown>) => work().then(reload).catch(report);

  const section = (title: string, items: Reminder[], empty: string) => (
    <Panel title={title}>
      {items.length === 0 ? (
        <Empty>{empty}</Empty>
      ) : (
        <ul className="list rows">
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
        {sleeping && <Tag tone="brand">sleeping: reminders are held, alarms still go out</Tag>}
      </header>
      <div className="alarms">
        {writable && (
          <Panel title="New reminder or alarm" actions={<Keys keys={["N"]} />}>
            <Editor field={field} timeZone={timeZone} onSaved={reload} />
          </Panel>
        )}
        <div className="stack alarm-lists">
          {list.error && (
            <ErrorState title="Could not load alarms." onRetry={reload}>
              {list.error}
            </ErrorState>
          )}
          {!list.data && !list.error && (
            <Panel>
              <Skeleton lines={8} />
            </Panel>
          )}
          {list.data && (
            <>
              {list.data.ringing.length > 0 && section("Due now", list.data.ringing, "")}
              {section(
                "Upcoming",
                list.data.upcoming,
                writable ? "Nothing scheduled. Type one in on the left." : "Nothing scheduled.",
              )}
              {section("Done", list.data.done, "Nothing finished yet.")}
            </>
          )}
        </div>
      </div>
      {editing && (
        <Dialog title={`Edit ${editing.kind}`} onClose={() => setEditing(null)}>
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
        <Confirm
          title={`Delete this ${deleting.kind}?`}
          confirm="Delete"
          onClose={() => setDeleting(null)}
          onConfirm={() => {
            const id = deleting.id;
            setDeleting(null);
            return act(() => unwrap(api.DELETE("/api/reminders/{reminder_id}", path(id))));
          }}
        >
          <p>
            {deleting.title}, {dayTime(deleting.due_at, timeZone!, now)}
          </p>
        </Confirm>
      )}
    </div>
  );
}
