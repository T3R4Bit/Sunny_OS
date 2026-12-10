/** Splitting a chat: one linked chat for each task, started only when the owner confirms. */
import { type Schemas, unwrap } from "@sunny-os/api";
import { Button, Dialog } from "@sunny-os/ui";
import { useEffect, useRef, useState } from "react";
import { api, notify, report } from "../lib/core";
import { Link } from "../lib/router";

type ChatLink = Schemas["ChatLink"];

const LIMIT = 4;
const href = (chat: ChatLink) =>
  `/chats/${encodeURIComponent(chat.id)}?profile=${encodeURIComponent(chat.profile)}`;

export function SplitLinks({ parent, chats }: { parent?: ChatLink | null; chats: ChatLink[] }) {
  if (!parent && chats.length === 0) return null;
  return (
    <nav className="row wrap split-links" aria-label="Linked chats">
      <span className="caption">{parent ? "Split from" : "Split into"}</span>
      {(parent ? [parent] : chats).map((chat) => (
        <Link key={chat.id} className="link" to={href(chat)}>
          {chat.title}
        </Link>
      ))}
    </nav>
  );
}

export function SplitButton({
  id,
  profile,
  onSplit,
  openRequest = 0,
}: {
  id: string;
  profile: string;
  onSplit: (made: ChatLink[]) => void;
  /** Each new value opens the dialog, for the /split command. */
  openRequest?: number;
}) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (openRequest) setOpen(true);
  }, [openRequest]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // The same list sent again keeps its request id, so a retry cannot start a task twice.
  const request = useRef({ tasks: "", id: "" });
  const tasks = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  const start = async () => {
    const key = tasks.join("\n");
    if (request.current.tasks !== key) request.current = { tasks: key, id: crypto.randomUUID() };
    setBusy(true);
    try {
      const { children } = await unwrap(
        api.POST("/api/chats/{chat_id}/split", {
          params: { path: { chat_id: id } },
          body: { profile, tasks, request_id: request.current.id },
        }),
      );
      onSplit(children);
      notify(children.length === 1 ? "Started 1 chat." : `Started ${children.length} chats.`);
      setOpen(false);
      setText("");
      request.current = { tasks: "", id: "" };
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button tone="ghost" size="sm" onClick={() => setOpen(true)}>
        Split
      </Button>
      {open && (
        <Dialog title="Split into chats" onClose={() => setOpen(false)}>
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void start();
            }}
          >
            <p className="dim">
              Each line starts its own chat and is sent at once. The new chats do not see this
              conversation, use the same folder and tools, and their model calls count as usual.
            </p>
            <label className="field">
              Tasks, one per line
              <textarea
                rows={5}
                value={text}
                aria-invalid={tasks.length > LIMIT || undefined}
                onChange={(e) => setText(e.target.value)}
              />
              <span className="field-hint">
                {tasks.length > LIMIT ? (
                  <span className="tone-danger tinted">Up to {LIMIT} tasks.</span>
                ) : (
                  `Up to ${LIMIT}.`
                )}
              </span>
            </label>
            <div className="actions">
              <Button
                type="submit"
                tone="primary"
                busy={busy}
                disabled={tasks.length === 0 || tasks.length > LIMIT}
              >
                {tasks.length > 1 ? `Start ${tasks.length} chats` : "Start chat"}
              </Button>
              <Button tone="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
