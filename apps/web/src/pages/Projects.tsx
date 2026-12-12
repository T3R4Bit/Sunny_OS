import { type ApprovalItem, type ProjectDetail, type ProjectList, unwrap } from "@sunny-os/api";
import { ago, Button, Empty, ErrorState, Keys, money, Panel, Skeleton, Tag } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { useState } from "react";
import { api, confirmLink, report, useApp, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { useHotkeys } from "../lib/hotkeys";
import { Link, navigate, useLocation } from "../lib/router";
import { Approval } from "../workspace/Thread";
import ProjectWizard from "./ProjectWizard";

export default function Projects() {
  const { path, query } = useLocation();
  const writable = useScope("chat");
  const making = writable && query.has("new");
  const [, , profile, project] = path.split("/").map(decodeURIComponent);
  const list = useResource<ProjectList>(() => unwrap(api.GET("/api/projects")), "projects");
  const startNew = () => navigate(`${path}?new`);
  useHotkeys({ n: startNew }, writable && !making);
  return (
    <div className="page">
      <header className="page-head">
        <h1>Projects</h1>
        {writable && (
          <Button onClick={startNew}>
            New project <Keys keys={["N"]} />
          </Button>
        )}
      </header>
      {making && <ProjectWizard onClose={() => navigate(path, true)} />}
      <div className="master" data-selected={project ? "" : undefined}>
        <nav className="panel master-list scroll" aria-label="Projects by profile">
          {list.error && (
            <ErrorState title="Could not load projects." onRetry={list.reload}>
              {list.error}
            </ErrorState>
          )}
          {!list.data && !list.error && <Skeleton lines={6} />}
          {list.data?.groups.map((group) => (
            <section key={group.profile} className="stack">
              <h2 className="label">{group.profile}</h2>
              {group.projects.length === 0 && <Empty>No projects in this profile.</Empty>}
              {group.projects.map((p) => (
                <div
                  key={p.id}
                  className="item"
                  data-active={(p.id === project && p.profile === profile) || undefined}
                >
                  <Link
                    className="grow"
                    aria-current={p.id === project && p.profile === profile ? "page" : undefined}
                    to={`/projects/${p.profile}/${encodeURIComponent(p.id)}`}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="item-meta">
                      {p.session_count} {p.session_count === 1 ? "session" : "sessions"} ·{" "}
                      {ago(p.last_active)}
                    </span>
                  </Link>
                </div>
              ))}
            </section>
          ))}
        </nav>
        <div className="master-detail scroll">
          <Link to="/projects" className="link mobile-only">
            ← All projects
          </Link>
          {profile && project ? (
            <Detail key={`${profile}/${project}`} profile={profile} id={project} />
          ) : (
            <Panel>
              <Empty>
                No project selected. Pick one from the list to see its sessions and git state.
              </Empty>
            </Panel>
          )}
        </div>
      </div>
    </div>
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
