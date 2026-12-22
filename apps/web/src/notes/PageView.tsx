/** One page: its head, its rows if it is a database, its text, and what belongs to it below. */
import { unwrap, type WidgetData } from "@sunny-os/api";
import { ago, Button, Confirm, Dialog, ErrorState, Panel, Skeleton } from "@sunny-os/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, confirmLink, notify, report, store, toggleTask, useApp } from "../lib/core";
import { Link, navigate } from "../lib/router";
import { type ButtonBlock, countWords, outline } from "./blocks";
import { DatabaseView } from "./DatabaseView";
import { asText } from "./database";
import { CategoryPick, MovePage, NewPage, Versions } from "./dialogs";
import { drafts } from "./drafts";
import { Editor, type EditorHandle } from "./Editor";
import { EventDialog, eventLine } from "./EventDialog";
import { copyPageLink, keepFile, vaultFiles } from "./files";
import { above, difference, nameOf, type PageRow, pageHref, parentOf, shownTitle } from "./model";
import { Cover, LookDialog, PageName, Properties, titleOf } from "./PageHead";
import { ingredientsOf, inSends } from "./recipes";
import { replacePage, usePage } from "./usePage";

const STATES = {
  saved: "Saved",
  editing: "Editing",
  saving: "Saving",
  offline: "Offline. Kept on this device",
} as const;

type Open = "new" | "move" | "versions" | "trash" | "event" | "look" | "category" | null;

export default function PageView({
  path,
  rows,
  writable,
  peek = false,
  onMoved = replacePage,
  onGone,
  categories = [],
  onPlace,
}: {
  path: string;
  rows: PageRow[];
  writable: boolean;
  /** The sidebar's categories, for a page at the top of the workspace. */
  categories?: string[];
  onPlace?: (category: string) => Promise<void>;
  /** Shown beside something else, without the way back to it. */
  peek?: boolean;
  onMoved?: (path: string) => void;
  /** Called when the page was put in the trash from here. */
  onGone?: () => void;
}) {
  const editor = useRef<EditorHandle>(null);
  const open = usePage(path, editor, onMoved);
  const { page, save } = open;
  const [dialog, setDialog] = useState<Open>(null);
  const [missing, setMissing] = useState<string | null>(null);
  const [beside, setBeside] = useState<string | null>(null);
  const [text, setText] = useState("");
  const root = useRef<HTMLElement>(null);
  const files = useMemo(() => vaultFiles(path), [path]);

  // The outline and the word count follow the typing at their own pace.
  const counting = useRef<ReturnType<typeof setTimeout>>(undefined);
  const count = () => {
    clearTimeout(counting.current);
    counting.current = setTimeout(() => setText(open.text()), 400);
  };
  useEffect(() => () => clearTimeout(counting.current), []);
  /** Whether this page is still the one shown, for what comes back after a while. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  useScroll(root, path, !!page && !peek);

  if (open.error) {
    return (
      <ErrorState title="This page cannot be shown." onRetry={open.retry}>
        {open.error}
      </ErrorState>
    );
  }
  if (!page) return <Skeleton lines={8} />;

  const memory = nameOf(path) === "__m";
  const own = writable && !page.read_only;
  const editable = own && !page.locked;
  const title = shownTitle(page);
  const looks = page.props ?? {};
  const linked = page.backlinks ?? [];
  const headings = outline(text.split("\n"));
  const words = countWords(text);
  const set = (props: Record<string, string | string[] | null>) =>
    void open.setProps(props).catch(report);
  const category = rows.find((r) => r.path === path)?.category ?? "";
  const placeable = writable && !!onPlace && !parentOf(path) && !memory;
  const ingredients = ingredientsOf(text || page.text, asText(looks.Ingredients));
  const shop = async () => {
    try {
      for (const items of inSends(ingredients)) {
        await unwrap(api.POST("/api/shopping", { body: { text: items } }));
      }
      const count = ingredients.length;
      notify(`Added ${count} ${count === 1 ? "item" : "items"} to Shopping.`, {
        action: { label: "Open", run: () => navigate("/shopping") },
      });
    } catch (reason) {
      report(reason);
    }
  };

  const move = async (body: { parent?: string; title?: string }) => {
    try {
      await open.flush();
      const moved = await unwrap(api.POST("/api/pages/move", { body: { path, ...body } }));
      if (body.parent !== undefined) {
        notify(`Moved ${title}.`, {
          action: {
            label: "Undo",
            run: () =>
              void unwrap(
                api.POST("/api/pages/move", {
                  body: { path: moved.path, parent: parentOf(path) },
                }),
              ).catch(report),
          },
        });
      }
      // The owner may have closed this page or gone on to another meanwhile.
      if (here.current) onMoved(moved.path);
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
  /** Makes a page inside this one and returns its name, to link to from the text. */
  const inside = async (database: boolean) => {
    const made = await unwrap(
      api.POST("/api/pages", {
        body: { parent: path, title: database ? "Database" : "Untitled", text: "", free: true },
      }),
    );
    if (database) {
      await unwrap(api.PUT("/api/pages/database", { body: { path: made.path, info: {} } }));
    }
    return made.path;
  };

  /** Another page for a block that shows it here. */
  const read = async (target: string) => {
    const query = { target, source: path };
    const found = await unwrap(api.GET("/api/pages/link", { params: { query } }));
    if (!found.path) return null;
    const other = await unwrap(
      api.GET("/api/pages/item", { params: { query: { path: found.path } } }),
    );
    return { path: other.path, title: shownTitle(other), text: other.text };
  };
  const openPage = (to: string) => navigate(pageHref(to));
  const make = async (button: ButtonBlock) => {
    const made = await unwrap(
      api.POST("/api/pages", {
        body: {
          parent: button.page ?? "",
          title: button.title || "Untitled",
          text: "",
          free: true,
          template: button.template ?? null,
        },
      }),
    );
    openPage(made.path);
  };

  const menu = (
    <details className="page-menu">
      <summary className="btn btn-ghost btn-sm">More</summary>
      {/* Picking anything closes it, as a menu does. */}
      <div
        className="menu-items"
        role="menu"
        onClick={(event) => {
          (event.currentTarget.parentElement as HTMLDetailsElement).open = false;
        }}
      >
        <Item
          on={page.favorite}
          run={() => set({ favorite: page.favorite ? null : "true" })}
          show={own}
        >
          {page.favorite ? "Remove from favorites" : "Add to favorites"}
        </Item>
        <Item run={() => setDialog("category")} show={placeable}>
          {category ? `Category: ${category}` : "Put in a category"}
        </Item>
        <Item run={() => void shop()} show={writable && ingredients.length > 0}>
          Add ingredients to Shopping
        </Item>
        <Item run={() => setDialog("look")} show={editable}>
          Icon, cover and font
        </Item>
        <Item run={() => setDialog("new")} show={editable}>
          New page inside
        </Item>
        <Item
          run={() =>
            void unwrap(api.PUT("/api/pages/database", { body: { path, info: {} } }))
              .then(() => open.retry())
              .catch(report)
          }
          show={editable && !page.database && !page.event && !memory}
        >
          Turn into a database
        </Item>
        <Item run={() => editor.current?.find()}>Find and replace</Item>
        <Item run={() => void copyPageLink(path)}>Copy link</Item>
        <Item
          run={() =>
            void navigator.clipboard
              .writeText(open.text())
              .then(() => notify("Copied as markdown."))
              .catch(report)
          }
        >
          Copy as markdown
        </Item>
        <Item
          run={() =>
            void unwrap(api.POST("/api/pages/duplicate", { body: { path } }))
              .then((made) => navigate(pageHref(made.path)))
              .catch(report)
          }
          show={own && !memory}
        >
          Duplicate
        </Item>
        <Item run={() => setDialog("versions")}>Versions</Item>
        <Item run={() => set({ locked: page.locked ? null : "true" })} show={own}>
          {page.locked ? "Unlock" : "Lock"}
        </Item>
        <Item run={() => setDialog("move")} show={editable && !memory}>
          Move to
        </Item>
        <Item run={() => setDialog("trash")} show={editable && !memory}>
          Move to trash
        </Item>
        <p className="caption">
          {words} {words === 1 ? "word" : "words"}
          {words > 250 ? `, ${Math.round(words / 230)} min to read` : ""}
          <br />
          Made {ago(page.created_at)}, changed {ago(page.updated_at)}
        </p>
      </div>
    </details>
  );

  return (
    <article
      ref={root}
      className="page-view"
      data-font={asText(looks.font) || undefined}
      data-size={asText(looks.size) || undefined}
      data-wide={looks.width === "full" || page.database || undefined}
      data-peek={peek || undefined}
    >
      <header className="page-bar">
        {peek ? (
          <Link to={pageHref(path)} className="link">
            Open as a page
          </Link>
        ) : (
          <nav className="crumbs" aria-label="Where this page is">
            <Link to="/workspace">Workspace</Link>
            {above(path).map((folder) => (
              <Link key={folder} to={pageHref(folder)} className="truncate">
                {nameOf(folder)}
              </Link>
            ))}
          </nav>
        )}
        <span className={`caption ${save.kind === "offline" ? "tone-warning tinted" : ""}`}>
          {page.read_only ? (
            "Written by Sunny OS"
          ) : page.locked ? (
            "Locked"
          ) : save.kind === "refused" ? (
            <span className="tone-danger tinted">Not saved</span>
          ) : save.kind === "saved" ? (
            `Saved ${ago(page.updated_at)}${page.author && page.author !== "You" ? ` by ${page.author}` : ""}`
          ) : (
            STATES[save.kind]
          )}
        </span>
        {menu}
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
              if (!save.gone) return void open.flush();
              try {
                const made = await unwrap(
                  api.POST("/api/pages", {
                    body: { parent: parentOf(path), title, text: open.text(), free: true },
                  }),
                );
                await drafts.drop(path);
                open.leave();
                if (made.path === path) open.retry();
                else onMoved(made.path);
              } catch (reason) {
                report(reason);
              }
            }}
          >
            {save.gone ? "Keep it as a new page" : "Try again"}
          </Button>
        </div>
      )}

      {looks.cover && <Cover value={asText(looks.cover)} files={files} />}
      {page.icon && (
        <button
          type="button"
          className="page-icon"
          aria-label="Change the icon"
          disabled={!editable}
          onClick={() => setDialog("look")}
        >
          {page.icon}
        </button>
      )}
      <h1 className="sr-only">{title}</h1>
      <PageName
        key={title}
        title={title}
        editable={editable && !page.event && !memory}
        fresh={/^Untitled( \d+)?$/.test(title) && !page.text.replace(/^---[\s\S]*?\n---\n/, "")}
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
      {!memory && !page.read_only && (
        <Properties page={page} rows={rows} editable={editable} setProps={open.setProps} />
      )}
      {page.project && (
        <p>
          <Link to={pageHref(`${path}/__m`)} className="link">
            What Sunny remembers
          </Link>
        </p>
      )}
      {page.database && (
        <DatabaseView path={path} pages={rows} editable={editable} onPeek={setBeside} />
      )}

      <Editor
        key={`${open.editorKey}:${editable}`}
        ref={editor}
        initial={open.text()}
        readOnly={!editable}
        label={`Text of ${title}`}
        pages={() => rows}
        follow={{ page: (target) => void openLink(target), url: confirmLink }}
        files={files}
        actions={{ page: inside, read, watch, make, openPage, report }}
        upload={keepFile}
        onEdit={open.onEdit}
        onText={(doc) => {
          open.onText(doc);
          count();
        }}
        onReady={() => {
          open.onReady();
          setText(open.text());
        }}
        onCopyLink={(heading) => void copyPageLink(path, heading)}
      />

      {!peek && headings.length > 2 && (
        <nav className="outline" aria-label="On this page">
          {headings.map((h) => (
            <button
              key={h.line}
              type="button"
              data-level={h.level}
              className="truncate"
              onClick={() => editor.current?.show(h.line)}
            >
              {h.text}
            </button>
          ))}
        </nav>
      )}

      <footer className="stack page-foot">
        {page.project && <ProjectTodos path={path} writable={writable} />}
        {linked.length > 0 && (
          <Panel title="Linked from">
            <ul className="list">
              {linked.map((from) => (
                <li key={from}>
                  <Link to={pageHref(from)} className="link">
                    {titleOf(from)}
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </footer>

      {dialog === "new" && <NewPage parent={path} onClose={() => setDialog(null)} />}
      {dialog === "category" && onPlace && (
        <CategoryPick
          page={title}
          current={category}
          categories={categories}
          onPick={onPlace}
          onClose={() => setDialog(null)}
        />
      )}
      {missing !== null && (
        <NewPage
          parent={page.project ? path : parentOf(path)}
          title={missing}
          onClose={() => setMissing(null)}
        />
      )}
      {dialog === "look" && (
        <LookDialog
          page={page}
          upload={keepFile}
          setProps={open.setProps}
          onClose={() => setDialog(null)}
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
            const change = difference(open.text(), old);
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
              await open.flush();
              const { id } = await unwrap(api.POST("/api/pages/trash", { body: { path } }));
              open.leave();
              notify(`Moved ${title} to the trash.`, {
                action: {
                  label: "Undo",
                  run: () =>
                    void unwrap(api.POST("/api/pages/restore", { body: { id } }))
                      .then((back) => navigate(pageHref(back.path)))
                      .catch(report),
                },
              });
              if (onGone) onGone();
              else navigate(pageHref(parentOf(path)));
            } catch (reason) {
              report(reason);
              setDialog(null);
            }
          }}
        >
          <p>Pages inside it go along. You can restore them from the trash at any time.</p>
        </Confirm>
      )}
      {beside && (
        <Dialog title={nameOf(beside)} className="peek" onClose={() => setBeside(null)}>
          <PageView
            key={beside}
            path={beside}
            rows={rows}
            writable={writable}
            peek
            onMoved={setBeside}
            onGone={() => setBeside(null)}
          />
        </Dialog>
      )}
    </article>
  );
}

/** Calls back when core says that a page changed. */
function watch(path: string, run: () => void): () => void {
  let seen = store.get().pages.revision;
  return store.subscribe(() => {
    const { revision, news } = store.get().pages;
    if (revision === seen) return;
    seen = revision;
    // Without the list of what changed, as after being offline, everything may have.
    if (!news || [...(news.paths ?? []), ...(news.gone ?? [])].includes(path)) run();
  });
}

function Item({
  run,
  show = true,
  on,
  children,
}: {
  run: () => void;
  show?: boolean;
  on?: boolean | undefined;
  children: React.ReactNode;
}) {
  if (!show) return null;
  return (
    <Button tone="ghost" size="sm" role="menuitem" active={on} onClick={run}>
      {children}
    </Button>
  );
}

/** A page opens where it was left, unless its address names a heading. */
function useScroll(root: React.RefObject<HTMLElement | null>, path: string, ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const box = root.current?.closest<HTMLElement>(".pages-main");
    if (!box) return;
    const key = `scroll:${path}`;
    const heading = decodeURIComponent(location.hash.slice(1));
    const at = Number(sessionStorage.getItem(key) ?? 0);
    // The text is measured as it is drawn, so the place is set again once it has been.
    const tries = [60, 250, 600].map((ms) =>
      setTimeout(() => {
        if (heading) {
          const found = [...box.querySelectorAll<HTMLElement>(".outline button")].find(
            (b) => b.textContent === heading,
          );
          found?.click();
        } else if (at && box.scrollTop < at) {
          box.scrollTop = at;
        }
      }, ms),
    );
    const stop = () => tries.forEach(clearTimeout);
    const keep = () => sessionStorage.setItem(key, String(box.scrollTop));
    box.addEventListener("scroll", keep, { passive: true });
    box.addEventListener("wheel", stop, { passive: true });
    box.addEventListener("pointerdown", stop);
    return () => {
      stop();
      box.removeEventListener("scroll", keep);
      box.removeEventListener("wheel", stop);
      box.removeEventListener("pointerdown", stop);
    };
  }, [root, path, ready]);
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
