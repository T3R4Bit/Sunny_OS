/** One page: its name, its text, and around it the to-dos, links and versions that belong to it. */
import type { ChangeSet, Text } from "@codemirror/state";
import { type Schemas, unwrap, type WidgetData } from "@sunny-os/api";
import { ago, Button, Confirm, ErrorState, Panel, Skeleton } from "@sunny-os/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, confirmLink, notify, report, toggleTask, useApp } from "../lib/core";
import { Link, navigate } from "../lib/router";
import { MovePage, NewPage, Versions } from "./dialogs";
import { drafts, holdPage, readPage, savePage } from "./drafts";
import { Editor, type EditorHandle } from "./Editor";
import { EventDialog, eventLine } from "./EventDialog";
import {
  above,
  type Change,
  difference,
  nameOf,
  type PageRow,
  pageHref,
  parentOf,
  shownTitle,
} from "./model";
import { PageSession, type SaveState } from "./session";

type Detail = Schemas["PageDetail"];

const LEAVING_MS = 1500;
const STATES = {
  saved: "Saved",
  editing: "Editing",
  saving: "Saving",
  offline: "Offline. Kept on this device",
} as const;

export default function PageView({
  path,
  rows,
  writable,
}: {
  path: string;
  rows: PageRow[];
  writable: boolean;
}) {
  const [page, setPage] = useState<Detail | null>(null);
  const [initial, setInitial] = useState("");
  const [error, setError] = useState("");
  const [save, setSave] = useState<SaveState>({ kind: "saved" });
  const [dialog, setDialog] = useState<"new" | "move" | "versions" | "trash" | "event" | null>(
    null,
  );
  const [missing, setMissing] = useState<string | null>(null);
  const changes = useApp((s) => s.pages);
  const link = useApp((s) => s.link);
  const session = useRef<PageSession | null>(null);
  const editor = useRef<EditorHandle>(null);
  const text = useRef<() => string>(() => "");
  /** Unsent text from an earlier visit, put in once the editor is there. */
  const waiting = useRef<Change | null>(null);
  const [attempt, setAttempt] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt asks for another try
  useEffect(() => {
    let live = true;
    const release = holdPage(path);
    setError("");
    void (async () => {
      try {
        const [draft, read] = await Promise.all([drafts.get(path), readPage(path)]);
        if (!live) return;
        // Core names the page as it is spelled, which an address may not.
        if (read.page.path !== path) return navigate(pageHref(read.page.path), true);
        const start = draft ? draft.known : read.page.text;
        text.current = () => start;
        session.current = new PageSession(
          draft ? { text: draft.known, version: draft.base } : read.page,
          {
            text: () => text.current(),
            apply: (change, by) => editor.current?.apply(change, by),
            save: (body, base) => savePage(path, body, base),
            keep: (next) => drafts.keep(path, next),
            drop: () => void drafts.drop(path),
            onState: (state) => live && setSave(state),
            onCopy: (copy) =>
              notify(`This page changed on the same lines elsewhere. Your text is in "${copy}".`),
            onSaved: (saved) => live && setPage(saved),
            later: (work, ms) => {
              const timer = setTimeout(work, ms);
              return () => clearTimeout(timer);
            },
          },
        );
        setInitial(start);
        setPage(read.page);
        // Text typed here earlier goes in as an edit, so it is sent and merged like any other.
        const unsent = draft && difference(draft.known, draft.text);
        if (draft && !unsent) void drafts.drop(path);
        waiting.current = unsent ?? null;
      } catch (reason) {
        if (live) setError(reason instanceof Error ? reason.message : "Request failed.");
      }
    })();
    const leaving = () => {
      if (document.visibilityState === "hidden") void session.current?.flush();
    };
    document.addEventListener("visibilitychange", leaving);
    return () => {
      live = false;
      document.removeEventListener("visibilitychange", leaving);
      session.current?.close();
      session.current = null;
      release();
    };
  }, [path, attempt]);

  // Changes made elsewhere: another device, Sunny, or Obsidian.
  useEffect(() => {
    const { revision, news } = changes;
    if (!revision || !session.current) return;
    if (news?.moved?.[path]) return navigate(pageHref(news.moved[path]), true);
    if (news?.gone?.includes(path)) {
      // When it was this window that trashed it, the page is about to close anyway.
      const timer = setTimeout(
        () => setSave({ kind: "refused", message: "", gone: true }),
        LEAVING_MS,
      );
      return () => clearTimeout(timer);
    }
    if (news && !news.paths.includes(path)) return;
    let live = true;
    unwrap(api.GET("/api/pages/item", { params: { query: { path } } }))
      .then((next) => {
        if (!live) return;
        session.current?.arrived(next);
        setPage(next);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [changes, path]);

  // Back in reach: send what waited.
  useEffect(() => {
    if (link === "open") void session.current?.flush();
  }, [link]);

  const onEdit = useCallback((change: ChangeSet) => session.current?.edited(change), []);
  const onText = useCallback((doc: Text) => {
    text.current = () => doc.toString();
  }, []);

  if (error) {
    return (
      <ErrorState title="This page cannot be shown." onRetry={() => setAttempt((n) => n + 1)}>
        {error}
      </ErrorState>
    );
  }
  if (!page) return <Skeleton lines={8} />;

  const editable = writable && !page.read_only;
  const title = shownTitle(page);
  const linked = page.backlinks ?? [];
  const move = async (body: { parent?: string; title?: string }) => {
    try {
      await session.current?.flush();
      const moved = await unwrap(api.POST("/api/pages/move", { body: { path, ...body } }));
      navigate(pageHref(moved.path), true);
    } catch (reason) {
      report(reason);
    }
  };
  const openLink = async (target: string) => {
    try {
      const found = await unwrap(
        api.GET("/api/pages/link", { params: { query: { target, source: path } } }),
      );
      if (found.path) navigate(pageHref(found.path));
      else if (editable) setMissing(nameOf(target));
      else notify(`There is no page called ${target}.`);
    } catch (reason) {
      report(reason);
    }
  };

  return (
    <article className="page-view">
      <header className="page-bar">
        <nav className="crumbs" aria-label="Where this page is">
          <Link to="/workspace">Workspace</Link>
          {above(path).map((folder) => (
            <Link key={folder} to={pageHref(folder)} className="truncate">
              {nameOf(folder)}
            </Link>
          ))}
        </nav>
        <span className={`caption ${save.kind === "offline" ? "tone-warning tinted" : ""}`}>
          {page.read_only ? (
            "Written by Sunny OS"
          ) : save.kind === "refused" ? (
            <span className="tone-danger tinted">Not saved</span>
          ) : save.kind === "saved" ? (
            `Saved ${ago(page.updated_at)}${page.author && page.author !== "You" ? ` by ${page.author}` : ""}`
          ) : (
            STATES[save.kind]
          )}
        </span>
        <div className="row wrap">
          {editable && (
            <Button size="sm" tone="ghost" onClick={() => setDialog("new")}>
              New page inside
            </Button>
          )}
          <Button size="sm" tone="ghost" onClick={() => setDialog("versions")}>
            Versions
          </Button>
          {editable && nameOf(path) !== "__m" && (
            <>
              <Button size="sm" tone="ghost" onClick={() => setDialog("move")}>
                Move
              </Button>
              <Button size="sm" tone="ghost" onClick={() => setDialog("trash")}>
                Move to trash
              </Button>
            </>
          )}
        </div>
      </header>

      {save.kind === "refused" && (
        <div className="state-error" role="alert">
          <p>
            <strong>{save.gone ? "This page was moved or deleted." : "This was not saved."}</strong>{" "}
            {save.gone ? "Your text is kept on this device." : save.message}
          </p>
          <Button
            size="sm"
            onClick={async () => {
              if (!save.gone) return void session.current?.flush();
              try {
                const made = await unwrap(
                  api.POST("/api/pages", {
                    body: { parent: parentOf(path), title, text: text.current() },
                  }),
                );
                await drafts.drop(path);
                session.current = null;
                if (made.path === path) setAttempt((n) => n + 1);
                else navigate(pageHref(made.path), true);
              } catch (reason) {
                report(reason);
              }
            }}
          >
            {save.gone ? "Keep it as a new page" : "Try again"}
          </Button>
        </div>
      )}

      <h1 className="sr-only">{title}</h1>
      <PageName
        key={title}
        title={title}
        editable={editable && !page.event && nameOf(path) !== "__m"}
        onRename={(next) => void move({ title: next })}
        onDone={() => editor.current?.focus()}
      />
      {page.event && (
        <div className="row wrap event-line">
          <EventTimes path={path} version={page.version} />
          {editable && (
            <Button size="sm" onClick={() => setDialog("event")}>
              Change event
            </Button>
          )}
        </div>
      )}
      {page.project && <ProjectLine page={page} editable={editable} />}

      <Editor
        key={`${path}:${attempt}`}
        ref={editor}
        initial={initial}
        readOnly={!editable}
        label={`Text of ${title}`}
        pages={() => rows}
        follow={{ page: (target) => void openLink(target), url: confirmLink }}
        onEdit={onEdit}
        onText={onText}
        onReady={() => {
          if (waiting.current) editor.current?.replace(waiting.current);
          waiting.current = null;
        }}
      />

      <footer className="stack page-foot">
        {page.project && <ProjectTodos path={path} writable={writable} />}
        {linked.length > 0 && (
          <Panel title="Linked from">
            <ul className="list">
              {linked.map((from) => (
                <li key={from}>
                  <Link to={pageHref(from)} className="link">
                    {nameOf(from) === "__m" ? `Memory of ${nameOf(parentOf(from))}` : nameOf(from)}
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </footer>

      {dialog === "new" && <NewPage parent={path} onClose={() => setDialog(null)} />}
      {missing !== null && (
        <NewPage
          parent={page.project ? path : parentOf(path)}
          title={missing}
          onClose={() => setMissing(null)}
        />
      )}
      {dialog === "move" && (
        <MovePage
          path={path}
          rows={rows}
          onClose={() => setDialog(null)}
          onPick={(parent) => {
            setDialog(null);
            void move({ parent });
          }}
        />
      )}
      {dialog === "versions" && (
        <Versions
          path={path}
          writable={editable}
          onClose={() => setDialog(null)}
          onUse={(old) => {
            const change = difference(text.current(), old);
            if (change) editor.current?.replace(change);
            setDialog(null);
          }}
        />
      )}
      {dialog === "event" && <EventDialog page={path} onClose={() => setDialog(null)} />}
      {dialog === "trash" && (
        <Confirm
          title={`Move ${title} to the trash?`}
          confirm="Move to trash"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await session.current?.flush();
              await unwrap(api.POST("/api/pages/trash", { body: { path } }));
              session.current = null;
              navigate(pageHref(parentOf(path)));
            } catch (reason) {
              report(reason);
              setDialog(null);
            }
          }}
        >
          <p>Pages inside it go along. You can restore them from the trash at any time.</p>
        </Confirm>
      )}
    </article>
  );
}

function PageName({
  title,
  editable,
  onRename,
  onDone,
}: {
  title: string;
  editable: boolean;
  onRename: (title: string) => void;
  onDone: () => void;
}) {
  const [value, setValue] = useState(title);
  const cancelled = useRef(false);
  if (!editable) return <p className="page-name">{title}</p>;
  return (
    <input
      type="text"
      className="page-name"
      aria-label="Page name"
      maxLength={100}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          cancelled.current = true;
          setValue(title);
          event.currentTarget.blur();
        }
        if (event.key === "Enter") {
          event.preventDefault();
          event.currentTarget.blur();
          onDone();
        }
      }}
      onBlur={() => {
        const next = value.trim();
        if (cancelled.current || !next) setValue(title);
        else if (next !== title) onRename(next);
        cancelled.current = false;
      }}
    />
  );
}

function EventTimes({ path, version }: { path: string; version: string }) {
  const [line, setLine] = useState("");
  // biome-ignore lint/correctness/useExhaustiveDependencies: read again when the page changes
  useEffect(() => {
    let live = true;
    unwrap(api.GET("/api/calendar/event", { params: { query: { page: path } } }))
      .then((event) => live && setLine(eventLine(event)))
      .catch((reason: Error) => live && setLine(reason.message));
    return () => {
      live = false;
    };
  }, [path, version]);
  return <span>{line}</span>;
}

const STATUSES = ["active", "someday", "done"];

function ProjectLine({ page, editable }: { page: Detail; editable: boolean }) {
  const options = STATUSES.includes(page.status) ? STATUSES : [page.status, ...STATUSES];
  return (
    <div className="row wrap">
      <label className="row">
        <span className="label">Status</span>
        <select
          value={page.status}
          disabled={!editable}
          onChange={async (event) => {
            try {
              await unwrap(
                api.PATCH("/api/pages/item", {
                  body: { path: page.path, props: { status: event.target.value || null } },
                }),
              );
            } catch (reason) {
              report(reason);
            }
          }}
        >
          {options.map((status) => (
            <option key={status} value={status}>
              {status || "not set"}
            </option>
          ))}
        </select>
      </label>
      <Link to={pageHref(`${page.path}/__m`)} className="link">
        What Sunny remembers
      </Link>
    </div>
  );
}

function ProjectTodos({ path, writable }: { path: string; writable: boolean }) {
  const data = useApp((s) => s.widgets.tasks?.data) as WidgetData["tasks"] | null | undefined;
  const [title, setTitle] = useState("");
  const mine = [...(data?.open ?? []), ...(data?.done_today ?? [])].filter(
    (task) => task.project === path,
  );
  return (
    <Panel title="To-dos">
      {mine.length > 0 ? (
        <ul className="list rows">
          {mine.map((task) => (
            <li key={task.id} className="todo">
              <label className="check grow">
                <input
                  type="checkbox"
                  checked={task.done}
                  disabled={!writable}
                  onChange={() => void toggleTask(task.id)}
                />
                <span className={task.done ? "done" : ""}>{task.title}</span>
              </label>
              {task.due && <span className="caption">{task.due}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty">No open to-dos for this project.</p>
      )}
      {writable && (
        <form
          className="row add-line"
          onSubmit={async (event) => {
            event.preventDefault();
            try {
              await unwrap(api.POST("/api/tasks", { body: { title, project: path } }));
              setTitle("");
            } catch (reason) {
              report(reason);
            }
          }}
        >
          <input
            type="text"
            className="grow"
            aria-label="New to-do for this project"
            placeholder="Add a to-do"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Button type="submit" disabled={!title.trim()}>
            Add
          </Button>
        </form>
      )}
    </Panel>
  );
}
