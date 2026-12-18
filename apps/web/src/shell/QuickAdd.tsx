/** One field for whatever comes to mind: it becomes a note, a to-do or an event. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Dialog } from "@sunny-os/ui";
import { useEffect, useRef, useState } from "react";
import { api, notify, report } from "../lib/core";
import { eventLine } from "../notes/EventDialog";
import { type QuickKind as Kind, likely, pageHref } from "../notes/model";

type Read = Schemas["LineRead"];

/** What was typed stays until it is added, so closing by accident loses nothing. */
const KEY = "sunny.quick";

export default function QuickAdd({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState(() => localStorage.getItem(KEY) ?? "");
  const [read, setRead] = useState<Read | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef("");
  const line = text.trim();
  latest.current = line;

  useEffect(() => localStorage.setItem(KEY, text), [text]);
  useEffect(() => {
    setRead(null);
    if (!line || line.includes("\n")) return;
    const timer = setTimeout(() => {
      unwrap(api.POST("/api/calendar/read", { body: { text: line.slice(0, 300) } }))
        .then((found) => latest.current === line && setRead(found))
        .catch(() => undefined);
    }, 180);
    return () => clearTimeout(timer);
  }, [line]);

  const add = async (kind: Kind) => {
    if (!line || busy) return;
    setBusy(true);
    try {
      // Enter may come before the line was read.
      const found =
        read ??
        (kind === "note"
          ? null
          : await unwrap(api.POST("/api/calendar/read", { body: { text: line.slice(0, 300) } })));
      const title = found?.title ?? line;
      const day = found?.start?.slice(0, 10) ?? null;
      let to = "/workspace/Inbox";
      if (kind === "note") {
        await unwrap(api.POST("/api/pages/capture", { body: { text: line } }));
      } else if (kind === "todo") {
        await unwrap(api.POST("/api/tasks", { body: { title: title.slice(0, 200), due: day } }));
        to = "/todos";
      } else {
        const made = await unwrap(
          api.POST("/api/calendar/event", {
            body: {
              title: title.slice(0, 100),
              start: found!.start!,
              end: found!.end ?? null,
              location: "",
              repeat: "",
            },
          }),
        );
        to = pageHref(made.path);
      }
      setText("");
      localStorage.removeItem(KEY);
      onClose();
      const words = { note: "Noted in Inbox.", todo: "To-do added.", event: "Event added." };
      notify(`${words[kind]} Open`, { to });
    } catch (error) {
      report(error);
      setBusy(false);
    }
  };

  const best = likely(read);
  const tone = (kind: Kind) => (kind === best ? "primary" : "secondary");
  return (
    <Dialog title="Quick add" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void add(best);
        }}
      >
        <textarea
          data-autofocus
          rows={3}
          maxLength={5000}
          aria-label="What is it?"
          placeholder="A thought, or lunch with Ana friday 1pm"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void add(best);
            }
          }}
        />
        <p className="caption" role="status">
          {read?.start
            ? `${read.title}: ${eventLine({
                page: "",
                title: read.title,
                start: read.start,
                end: read.end ?? null,
                location: "",
                repeat: "",
              })}`
            : "Enter adds it. Shift Enter starts a new line."}
        </p>
        <div className="actions">
          <Button tone={tone("note")} busy={busy} disabled={!line} onClick={() => void add("note")}>
            Note
          </Button>
          <Button tone={tone("todo")} busy={busy} disabled={!line} onClick={() => void add("todo")}>
            To-do
          </Button>
          <Button
            tone={tone("event")}
            busy={busy}
            disabled={!read?.start}
            onClick={() => void add("event")}
          >
            Event
          </Button>
          <Button tone="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
