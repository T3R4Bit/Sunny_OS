import {
  type ApprovalItem,
  type ProjectDetail,
  type ProjectList,
  unwrap,
  type WidgetData,
} from "@sunny-os/api";
import { ago, Button, Empty, ErrorState, Keys, money, Panel, Skeleton, Tag } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useState } from "react";
import { api, confirmLink, report, useApp, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { useHotkeys } from "../lib/hotkeys";
import { Link, navigate, useLocation } from "../lib/router";
import { isActive, isDone, openProjects, type PageRow, pageHref } from "../notes/model";
import { Approval } from "../workspace/Thread";
import ProjectWizard from "./ProjectWizard";

/**
 * The owner's projects, which are pages, and below them the folders Sunny's agents work in, with
 * their chats, boards and git state.
 */
export default function Projects({ rows, onNew }: { rows: PageRow[] | null; onNew: () => void }) {
  const { path, query } = useLocation();
  const writable = useScope("chat");
  const making = writable && query.has("new");
  const [, , profile, project] = path.split("/").map(decodeURIComponent);
  useHotkeys({ n: onNew }, writable && !making);
  return (
    <div className="page">
      <header className="page-head">
        <h1>Projects</h1>
        {writable && (
          <div className="row">
            <Button onClick={() => navigate(`${path}?new`)}>New code project</Button>
            <Button tone="primary" onClick={onNew}>
              New project <Keys keys={["N"]} />
            </Button>
          </div>
        )}
      </header>
      {making && <ProjectWizard onClose={() => navigate(path, true)} />}
      {profile && project ? (
        <>
          <Link to="/projects" className="link">
            ← All projects
          </Link>
          <Detail key={`${profile}/${project}`} profile={profile} id={project} />
        </>
      ) : (
        <>
          <Own rows={rows} />
          <Code />
        </>
      )}
    </div>
  );
}

/** Projects kept as pages. A finished one is out of the way, not gone. */
function Own({ rows }: { rows: PageRow[] | null }) {
  const tasks = (useApp((s) => s.widgets.tasks?.data) as WidgetData["tasks"] | null)?.open;
  const open = openProjects(rows ?? []);
  const done = rows?.filter((r) => r.project && isDone(r)) ?? [];
  const list = (shown: PageRow[]) => (
    <ul className="list rows">
      {shown.map((row) => {
        const left = tasks?.filter((t) => t.project === row.path).length ?? 0;
        return (
          <li key={row.path} className="spread">
            <Link to={pageHref(row.path)} className="grow page-link">
              <span className="truncate">
                {row.icon} {row.title}
              </span>
              <span className="item-meta truncate">{row.summary}</span>
            </Link>
            {left > 0 && <span className="caption">{left} to-do</span>}
            {row.status && <Tag tone={isActive(row) ? "brand" : "neutral"}>{row.status}</Tag>}
          </li>
        );
      })}
    </ul>
  );
  return (
    <Panel
      title="Your projects"
      actions={
        rows?.some((r) => r.path.toLowerCase() === "projects" && r.database) && (
          <Link to={pageHref("projects")} className="link">
            As a table or board
          </Link>
        )
      }
    >
      {!rows ? <Skeleton lines={4} /> : open.length ? list(open) : <Empty>No open projects.</Empty>}
      {done.length > 0 && (
        <details className="finished">
          <summary className="caption">Finished: {done.length}</summary>
          {list(done)}
        </details>
      )}
    </Panel>
  );
}

function Code() {
  const list = useResource<ProjectList>(() => unwrap(api.GET("/api/projects")), "projects");
  return (
    <Panel title="Code projects">
      {list.error && (
        <ErrorState title="Could not load code projects." onRetry={list.reload}>
          {list.error}
        </ErrorState>
      )}
      {!list.data && !list.error && <Skeleton lines={6} />}
      <div className="stack">
        {list.data?.groups.map((group) => (
          <section key={group.profile} aria-label={group.profile}>
            <h3 className="label">{group.profile}</h3>
            {group.projects.length === 0 && <Empty>No projects in this profile.</Empty>}
            <ul className="list rows">
              {group.projects.map((p) => (
                <li key={p.id} className="spread">
                  <Link
                    className="grow page-link"
                    to={`/projects/${p.profile}/${encodeURIComponent(p.id)}`}
                  >
                    <span className="truncate">{p.name}</span>
                  </Link>
                  <span className="caption">
                    {p.session_count} {p.session_count === 1 ? "session" : "sessions"} ·{" "}
                    {ago(p.last_active)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Panel>
  );
}

function Detail({ profile, id }: { profile: string; id: string }) {
  const writable = useScope("chat");
  const detail = useResource<ProjectDetail>(
    () =>
      unwrap(
        api.GET("/api/projects/{profile}/{project_id}", {
          params: { path: { profile, project_id: id } },
        }),
      ),
    `project:${profile}/${id}`,
  );
  const approvals = useApp((s) => s.widgets.approvals?.data) as
    | { pending: ApprovalItem[] }
    | undefined;
  const [starting, setStarting] = useState(false);
  if (detail.error) {
    return (
      <ErrorState title="Could not load this project." onRetry={detail.reload}>
        {detail.error}
      </ErrorState>
    );
  }
  const data = detail.data;
  if (!data) {
    return (
      <Panel>
        <Skeleton lines={10} />
      </Panel>
    );
  }
  const sessionIds = new Set(data.sessions?.map((s) => s.id));
  const waiting =
    approvals?.pending.filter(
      (a) => a.project === data.project.name || sessionIds.has(a.session_id),
    ) ?? [];
  const missing = (name: string) => data.unavailable?.includes(name);
  const start = async () => {
    setStarting(true);
    try {
      const made = await unwrap(
        api.POST("/api/sessions", {
          body: { profile, cwd: data.project.path ?? null, request_id: crypto.randomUUID() },
        }),
      );
      navigate(`/chats/${encodeURIComponent(made.id)}?profile=${profile}`);
    } catch (error) {
      report(error);
      setStarting(false);
    }
  };

  return (
    <div className="stack">
      <div className="row spread wrap">
        <div className="stack tight">
          <h2 className="section-title">{data.project.name}</h2>
          <div className="caption">
            <span className="mono">{data.project.path}</span> · {money(data.project.cost_usd ?? 0)}{" "}
            recorded cost
          </div>
        </div>
        {writable && (
          <Button tone="primary" busy={starting} onClick={() => void start()}>
            New session in project
          </Button>
        )}
      </div>
      {waiting.map((item) => (
        <Approval key={item.id} item={item} />
      ))}
      <div className="columns">
        <Panel title="Sessions">
          {data.sessions?.length ? (
            <ul className="list">
              {data.sessions.map((s) => (
                <li key={s.id}>
                  <Link
                    className="grow truncate link"
                    to={`/chats/${encodeURIComponent(s.id)}?profile=${profile}`}
                  >
                    {s.title}
                  </Link>
                  <span className="caption">{ago(s.last_active)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No sessions in this project.</Empty>
          )}
        </Panel>
        <Panel title="Board">
          {data.board?.length ? (
            <div className="board">
              {data.board.map((column) => (
                <section key={column.name}>
                  <h3 className="label">
                    {column.name} · {column.cards.length}
                  </h3>
                  {column.cards.map((card) => (
                    <div key={card} className="board-card">
                      {card}
                    </div>
                  ))}
                </section>
              ))}
            </div>
          ) : (
            <Empty>{missing("board") ? "Board unavailable." : "No board."}</Empty>
          )}
        </Panel>
        <Panel
          title="Git status"
          actions={
            data.git && (
              <span className="mono">
                {data.git.branch}{" "}
                <span className="faint">
                  ↑{data.git.ahead} ↓{data.git.behind}
                </span>
              </span>
            )
          }
        >
          {data.git ? (
            data.git.files?.length ? (
              <>
                <div className="caption">
                  {data.git.files.length} changed ·{" "}
                  <span className="mono">
                    +{data.git.added} −{data.git.removed}
                  </span>
                </div>
                <ul className="list">
                  {data.git.files.map((f) => (
                    <li key={f.path} className="mono">
                      <Tag>{f.status}</Tag>
                      <span className="grow truncate" title={f.path}>
                        {f.path}
                      </span>
                      {f.added != null && (
                        <span className="faint">
                          +{f.added} −{f.removed ?? 0}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <Empty>Working tree is clean.</Empty>
            )
          ) : (
            <Empty>{missing("git") ? "Git status unavailable." : "Not a git repository."}</Empty>
          )}
        </Panel>
        <Panel title="Worktree lanes">
          {data.worktrees?.length ? (
            <ul className="list loose">
              {data.worktrees.map((w) => (
                <li key={`${w.path}${w.branch}`} className="stack">
                  <div className="row">
                    <Tag tone={w.main ? "brand" : "neutral"}>{w.branch ?? "detached"}</Tag>
                    <span className="caption mono truncate">{w.path}</span>
                  </div>
                  <span className="dim truncate">
                    {w.sessions?.length ? w.sessions.join(" · ") : "no sessions"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <Empty>No worktrees.</Empty>
          )}
        </Panel>
        <Panel title="AGENTS.md" className="span-all">
          {data.agents_md ? (
            <div className="preview">
              <Markdown text={data.agents_md} onLink={confirmLink} />
            </div>
          ) : (
            <Empty>No AGENTS.md in this project.</Empty>
          )}
        </Panel>
      </div>
    </div>
  );
}
