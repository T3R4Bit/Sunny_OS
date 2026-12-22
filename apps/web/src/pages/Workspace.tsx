/**
 * The Workspace tab: pages, the calendar, to-dos, shopping and projects. The list of them and the
 * page tree are on the left; what was picked is beside it.
 */
import { unwrap, type WidgetData } from "@sunny-os/api";
import { ago, Button, Empty, ErrorState, Keys, Panel, Skeleton, Tag } from "@sunny-os/ui";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { ShoppingRow } from "../components/ShoppingRow";
import { api, report, toggleTask, useApp, useScope } from "../lib/core";
import { useMedia, useResource } from "../lib/hooks";
import { useHotkeys } from "../lib/hotkeys";
import { isDesktop } from "../lib/platform";
import { Link, navigate, useLocation } from "../lib/router";
import { dayOf, eventClock, eventDay, longDay } from "../notes/calendar";
import {
  added,
  type Layout,
  layoutOf,
  placed,
  removed,
  renamed,
  shifted,
  taken,
} from "../notes/categories";
import { CategoryName, NewPage, Trash } from "../notes/dialogs";
import { drafts, readWorkspace, saveCategories, sendDrafts } from "../notes/drafts";
import { ImportDialog } from "../notes/ImportDialog";
import {
  isActive,
  nameOf,
  openProjects,
  type PageRow,
  pageFromUrl,
  pageHref,
  parentOf,
  recent,
} from "../notes/model";
import { type CategoryAction, type Move, Tree } from "../notes/Tree";
import { HOME, VIEWS, type ViewPath, viewOf } from "../notes/views";

// The editor is by far the largest part, and the front page does without it.
const PageView = lazy(() => import("../notes/PageView"));
const Projects = lazy(() => import("./Projects"));
const SHOWN = {
  "/calendar": lazy(() => import("./Calendar")),
  "/todos": lazy(() => import("./Todos")),
  "/shopping": lazy(() => import("./Shopping")),
} satisfies Partial<Record<ViewPath, unknown>>;

export default function Workspace() {
  const { path: address, query } = useLocation();
  const path = pageFromUrl(address);
  const view = viewOf(address);
  const narrow = useMedia("(max-width: 760px)");
  const writable = useScope("chat");
  const revision = useApp((s) => s.pages.revision);
  const link = useApp((s) => s.link);
  const pages = useResource(readWorkspace, "pages");
  const [adding, setAdding] = useState<{
    parent: string;
    project?: boolean;
    category?: string;
  } | null>(null);
  const [naming, setNaming] = useState<{ name?: string } | null>(null);
  const [trash, setTrash] = useState(false);
  const [importing, setImporting] = useState(false);
  const [stuck, setStuck] = useState<string[]>([]);

  // One read for a burst of changes, such as a page being typed in.
  const { reload } = pages;
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    const timer = setTimeout(reload, 400);
    return () => clearTimeout(timer);
  }, [revision, reload]);

  const opened = useRef(path);
  opened.current = path;
  useEffect(() => {
    if (link === "open") void sendDrafts(opened.current).then(setStuck);
  }, [link]);

  // The command palette opens the dialogs through the address. The views have their own.
  const asked = view ? null : query.get("new");
  const bringIn = !view && query.has("import");
  useEffect(() => {
    if (asked === null && !bringIn) return;
    navigate(address, true);
    if (!writable) return;
    if (bringIn) setImporting(true);
    else setAdding({ parent: path, project: asked === "project" });
  }, [asked, bringIn, address, path, writable]);
  useHotkeys({ n: () => setAdding({ parent: path }) }, writable && !view);

  const rows = pages.data?.pages ?? [];
  const categories = pages.data?.categories ?? [];
  const here = rows.find((r) => r.path === path);
  // The layout as it is when a change is made, not when this was drawn.
  const layout = useRef<Layout>([]);
  layout.current = layoutOf(rows, categories);
  const arrange = async (next: Layout) => {
    try {
      pages.set(await saveCategories(next));
    } catch (error) {
      report(error);
    }
  };
  /** Keeps the open page in sight when it, or a page it is inside, moves. */
  const follow = (from: string, to: string) => {
    if (path === from || path.startsWith(`${from}/`)) {
      navigate(pageHref(to + path.slice(from.length)), true);
    }
  };
  const move = async ({ path: from, parent, before, category }: Move) => {
    try {
      const moved = await unwrap(
        api.POST("/api/pages/move", {
          body: { path: from, parent, ...(before === undefined ? {} : { before }) },
        }),
      );
      follow(from, moved.path);
      const was = rows.find((r) => r.path === from);
      if (category !== undefined && (parentOf(from) || was?.category !== category)) {
        await arrange(placed(layout.current, nameOf(moved.path), category));
      }
    } catch (error) {
      report(error);
    }
  };
  const place = async (from: string, category: string) => {
    try {
      let at = from;
      if (parentOf(from)) {
        at = (await unwrap(api.POST("/api/pages/move", { body: { path: from, parent: "" } }))).path;
        follow(from, at);
      }
      await arrange(placed(layout.current, nameOf(at), category));
    } catch (error) {
      report(error);
    }
  };
  const changeCategory = (name: string, action: CategoryAction) => {
    if (action === "rename") return setNaming({ name });
    const next =
      action === "remove"
        ? removed(layout.current, name)
        : shifted(layout.current, name, action === "up" ? -1 : 1);
    void arrange(next);
  };

  return (
    <div className="page full pages" data-open={path || view ? true : undefined}>
      <aside className="pages-side">
        <Search />
        {!narrow && <Views current={path ? "" : (view?.path ?? HOME.path)} />}
        <div className="scroll grow">
          {rows.some((r) => r.favorite) && (
            <>
              <h2 className="label tree-label">Favorites</h2>
              <ul className="tree favorites">
                {rows
                  .filter((r) => r.favorite)
                  .map((r) => (
                    <li key={r.path}>
                      <div className="tree-row" data-active={r.path === path || undefined}>
                        <span className="tree-fold" data-leaf />
                        <Link to={pageHref(r.path)} className="grow truncate">
                          {r.icon && (
                            <span className="tree-icon" aria-hidden="true">
                              {r.icon}
                            </span>
                          )}
                          {r.title}
                        </Link>
                      </div>
                    </li>
                  ))}
              </ul>
            </>
          )}
          {pages.data ? (
            <Tree
              rows={rows}
              categories={categories}
              current={path}
              writable={writable}
              onNew={(parent, category) => setAdding({ parent, category })}
              onMove={(next) => void move(next)}
              onPlace={(from, category) => void place(from, category)}
              onCategory={changeCategory}
            />
          ) : pages.error ? (
            <ErrorState onRetry={reload}>{pages.error}</ErrorState>
          ) : (
            <Skeleton lines={6} />
          )}
        </div>
        <div className="row wrap">
          {writable && (
            <Button size="sm" onClick={() => setAdding({ parent: "" })}>
              New page <Keys keys={["N"]} />
            </Button>
          )}
          {writable && (
            <Button size="sm" tone="ghost" onClick={() => setNaming({})}>
              New category
            </Button>
          )}
          <Button size="sm" tone="ghost" onClick={() => setTrash(true)}>
            Trash
          </Button>
          {writable && !isDesktop && (
            <Button size="sm" tone="ghost" onClick={() => setImporting(true)}>
              Import
            </Button>
          )}
          {!isDesktop && (
            <a className="btn btn-ghost btn-sm" href="/api/pages/export" download>
              Export
            </a>
          )}
        </div>
      </aside>
      <section key={view?.path ?? "pages"} className="pages-main">
        {narrow && !path && <Views current={view?.path ?? HOME.path} strip />}
        {view ? (
          <Suspense fallback={<Skeleton lines={8} />}>
            <Shown
              view={view.path}
              rows={pages.data?.pages ?? null}
              onNew={() => setAdding({ parent: "", project: true })}
            />
          </Suspense>
        ) : !path ? (
          <Front
            rows={pages.data?.pages ?? null}
            stuck={stuck}
            writable={writable}
            onNew={(project) => setAdding({ parent: "", project })}
            onStuck={setStuck}
          />
        ) : here?.folder_only ? (
          <Folder row={here} rows={rows} writable={writable} />
        ) : (
          <Suspense fallback={<Skeleton lines={8} />}>
            <PageView
              key={path}
              path={path}
              rows={rows}
              writable={writable}
              categories={categories}
              onPlace={(category) => arrange(placed(layout.current, nameOf(path), category))}
            />
          </Suspense>
        )}
      </section>
      {adding && <NewPage {...adding} onClose={() => setAdding(null)} />}
      {naming && (
        <CategoryName
          name={naming.name}
          taken={(name) => taken(layout.current, name, naming.name)}
          onSave={async (name) => {
            const next = naming.name
              ? renamed(layout.current, naming.name, name)
              : added(layout.current, name);
            pages.set(await saveCategories(next));
          }}
          onClose={() => setNaming(null)}
        />
      )}
      {trash && <Trash writable={writable} onClose={() => setTrash(false)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
    </div>
  );
}

function Shown({
  view,
  rows,
  onNew,
}: {
  view: ViewPath;
  rows: PageRow[] | null;
  onNew: () => void;
}) {
  if (view === "/projects") return <Projects rows={rows} onNew={onNew} />;
  const View = SHOWN[view];
  return <View />;
}

/** Home, the calendar, the lists and projects, with how much is open in each list. */
function Views({ current, strip }: { current: string; strip?: boolean }) {
  const tasks = useApp((s) => s.widgets.tasks?.data) as WidgetData["tasks"] | null | undefined;
  const shopping = useApp((s) => s.widgets.shopping?.data) as
    | WidgetData["shopping"]
    | null
    | undefined;
  const open: Record<string, number | undefined> = {
    "/todos": tasks?.open.length,
    "/shopping": shopping?.items.length,
  };
  return (
    <nav className="views" aria-label="Workspace" data-strip={strip}>
      {[HOME, ...VIEWS].map(({ path, title }) => (
        <Link
          key={path}
          to={path}
          className="nav-item"
          aria-current={path === current ? "page" : undefined}
        >
          <span className="truncate">{title}</span>
          {!!open[path] && <span className="caption">{open[path]}</span>}
        </Link>
      ))}
    </nav>
  );
}

function Search() {
  const [query, setQuery] = useState("");
  const text = query.trim();
  const [asked, setAsked] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), 150);
    return () => clearTimeout(timer);
  }, [text]);
  const found = useResource(
    async () =>
      asked
        ? (await unwrap(api.GET("/api/pages/search", { params: { query: { q: asked } } }))).hits
        : [],
    asked,
  );
  return (
    <div className="pages-search">
      <input
        type="search"
        data-search
        aria-label="Search pages"
        placeholder="Search pages"
        maxLength={200}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setQuery("");
          const first = found.data?.[0];
          if (event.key === "Enter" && first) {
            navigate(pageHref(first.path));
            setQuery("");
          }
        }}
      />
      {text && (
        <ul className="pages-hits" aria-label="Pages found">
          {found.data?.map((hit) => (
            <li key={hit.path}>
              <Link to={pageHref(hit.path)} className="item" onClick={() => setQuery("")}>
                <span className="truncate">{hit.title}</span>
                <span className="item-meta truncate">{hit.excerpt || parentOf(hit.path)}</span>
              </Link>
            </li>
          ))}
          {found.error && <li className="empty">{found.error}</li>}
          {found.data?.length === 0 && asked === text && (
            <li className="empty">No page has that.</li>
          )}
        </ul>
      )}
    </div>
  );
}

/** A folder that has no page of its own: what is in it, and an offer to write one. */
function Folder({ row, rows, writable }: { row: PageRow; rows: PageRow[]; writable: boolean }) {
  const inside = rows.filter((r) => r.parent === row.path);
  return (
    <div className="stack">
      <header className="page-head">
        <h1>{row.title}</h1>
        {writable && !row.read_only && (
          <Button
            onClick={async () => {
              try {
                await unwrap(
                  api.POST("/api/pages", {
                    body: { parent: row.parent, title: row.title, text: "", free: false },
                  }),
                );
              } catch (error) {
                report(error);
              }
            }}
          >
            Write on this page
          </Button>
        )}
      </header>
      <PageLinks rows={inside} />
    </div>
  );
}

function PageLinks({ rows }: { rows: PageRow[] }) {
  return (
    <ul className="list rows">
      {rows.map((row) => (
        <li key={row.path} className="spread">
          <Link to={pageHref(row.path)} className="grow page-link">
            <span className="truncate">{row.title}</span>
            <span className="item-meta truncate">{row.summary || parentOf(row.path)}</span>
          </Link>
          {row.updated_at && <span className="caption">{ago(row.updated_at)}</span>}
        </li>
      ))}
    </ul>
  );
}

function Front({
  rows,
  stuck,
  writable,
  onNew,
  onStuck,
}: {
  rows: PageRow[] | null;
  stuck: string[];
  writable: boolean;
  onNew: (project: boolean) => void;
  onStuck: (paths: string[]) => void;
}) {
  const events = (useApp((s) => s.widgets.events?.data) as WidgetData["events"] | null)?.events;
  const tasks = (useApp((s) => s.widgets.tasks?.data) as WidgetData["tasks"] | null)?.open;
  const shopping = (useApp((s) => s.widgets.shopping?.data) as WidgetData["shopping"] | null)
    ?.items;
  const projects = openProjects(rows ?? []);
  const latest = rows ? recent(rows, 8) : [];
  const today = dayOf(new Date());
  return (
    <div className="stack">
      <header className="page-head">
        <h1>Workspace</h1>
        {writable && (
          <div className="row">
            <Button onClick={() => onNew(true)}>New project</Button>
            <Button tone="primary" onClick={() => onNew(false)}>
              New page
            </Button>
          </div>
        )}
      </header>
      {stuck.map((path) => (
        <Unsent key={path} path={path} onDone={() => onStuck(stuck.filter((p) => p !== path))} />
      ))}
      <div className="columns">
        <Panel
          title="Projects"
          actions={
            <Link to="/projects" className="link">
              All projects
            </Link>
          }
        >
          {!rows ? (
            <Skeleton />
          ) : projects.length ? (
            <ul className="list rows">
              {projects.slice(0, 8).map((row) => {
                const open = tasks?.filter((t) => t.project === row.path).length ?? 0;
                return (
                  <li key={row.path} className="spread">
                    <Link to={pageHref(row.path)} className="grow page-link">
                      <span className="truncate">{row.title}</span>
                      <span className="item-meta truncate">{row.summary}</span>
                    </Link>
                    {open > 0 && <span className="caption">{open} to-do</span>}
                    {row.status && (
                      <Tag tone={isActive(row) ? "brand" : "neutral"}>{row.status}</Tag>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>No projects yet.</Empty>
          )}
        </Panel>
        <Panel
          title="Coming up"
          actions={
            <Link to="/calendar" className="link">
              Calendar
            </Link>
          }
        >
          {events?.length ? (
            <ul className="list rows">
              {events.slice(0, 6).map((event) => {
                const day = eventDay(event.start);
                return (
                  <li key={event.id} className="spread">
                    {event.page ? (
                      <Link to={pageHref(event.page)} className="grow truncate">
                        {event.title}
                      </Link>
                    ) : (
                      <span className="grow truncate">{event.title}</span>
                    )}
                    <span className="caption">
                      {day <= today ? "Today" : longDay(day)}
                      {event.all_day ? "" : `, ${eventClock(event.start)}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Empty>No events in the next three days.</Empty>
          )}
        </Panel>
        <Panel
          title="To-dos"
          actions={
            <Link to="/todos" className="link">
              All to-dos
            </Link>
          }
        >
          {tasks?.length ? (
            <ul className="list rows">
              {tasks.slice(0, 8).map((task) => (
                <li key={task.id} className="todo">
                  <label className="check grow">
                    <input
                      type="checkbox"
                      checked={task.done}
                      disabled={!writable}
                      onChange={() => void toggleTask(task.id)}
                    />
                    <span>{task.title}</span>
                  </label>
                  {task.project && (
                    <Link to={pageHref(task.project)} className="caption">
                      {nameOf(task.project)}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No open to-dos.</Empty>
          )}
        </Panel>
        <Panel
          title="Shopping"
          actions={
            <Link to="/shopping" className="link">
              The whole list
            </Link>
          }
        >
          {shopping?.length ? (
            <ul className="list rows">
              {shopping.slice(0, 8).map((item) => (
                <ShoppingRow key={item.id} item={item} writable={writable} />
              ))}
            </ul>
          ) : (
            <Empty>The list is empty.</Empty>
          )}
        </Panel>
        <Panel title="Recent pages" className="span-all">
          {latest.length ? <PageLinks rows={latest} /> : <Empty>No pages yet.</Empty>}
        </Panel>
      </div>
    </div>
  );
}

/** Text typed on this device for a page that is gone. It is kept until the owner decides. */
function Unsent({ path, onDone }: { path: string; onDone: () => void }) {
  return (
    <div className="state-error" role="alert">
      <p>
        <strong>Text for {nameOf(path)} was never saved.</strong> The page was moved or deleted
        before this device was back online.
      </p>
      <div className="row">
        <Button
          size="sm"
          onClick={async () => {
            const draft = await drafts.get(path);
            if (!draft) return onDone();
            try {
              const made = await unwrap(
                api.POST("/api/pages", {
                  body: {
                    parent: "notes",
                    title: `${nameOf(path)} (recovered)`,
                    free: true,
                    text: draft.text,
                  },
                }),
              );
              await drafts.drop(path);
              onDone();
              navigate(pageHref(made.path));
            } catch (error) {
              report(error);
            }
          }}
        >
          Keep it as a page
        </Button>
        <Button
          size="sm"
          tone="danger"
          onClick={async () => {
            await drafts.drop(path);
            onDone();
          }}
        >
          Discard
        </Button>
      </div>
    </div>
  );
}
