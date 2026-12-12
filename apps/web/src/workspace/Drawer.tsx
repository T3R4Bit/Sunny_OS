/** The context drawer: this chat, agents at work, what Sunny remembers, and past chats. */
import {
  type ApprovalItem,
  type ChatList,
  type ChatRow,
  type ChatThread,
  type FactList,
  unwrap,
  type WidgetData,
} from "@sunny-os/api";
import {
  ago,
  Button,
  Empty,
  ErrorState,
  Skeleton,
  shortDate,
  Tag,
  VirtualList,
} from "@sunny-os/ui";
import { type KeyboardEvent, useEffect, useState } from "react";
import { api, decideApproval, report, useApp, useScope } from "../lib/core";
import { type Resource, useResource } from "../lib/hooks";
import { MOD } from "../lib/hotkeys";
import { Link } from "../lib/router";
import { SplitLinks } from "../pages/ChatSplit";
import { queueRows } from "../widgets/queueRows";
import type { Artifact } from "./model";

export type DrawerTab = "context" | "agents" | "memory" | "history";

const TABS: { id: DrawerTab; label: string }[] = [
  { id: "context", label: "Context" },
  { id: "agents", label: "Agents" },
  { id: "memory", label: "Memory" },
  { id: "history", label: "History" },
];

const chatHref = (id: string, profile: string) =>
  `/chats/${encodeURIComponent(id)}?profile=${encodeURIComponent(profile)}`;

// ── context ──────────────────────────────────────────────────────────────────

function ContextTab({
  thread,
  onMove,
}: {
  thread: ChatThread | null | undefined;
  onMove: () => void;
}) {
  const writable = useScope("chat");
  if (!thread) return <Skeleton lines={5} />;
  const chat = thread.chat;
  return (
    <div className="drawer-section stagger">
      <dl className="facts">
        {/* Changed from the chip in the chat's header, the one place it is set. */}
        <dt>Model</dt>
        <dd className="mono">{thread.model || "default"}</dd>
        <dt>Profile</dt>
        <dd>{chat.profile}</dd>
        <dt>Folder</dt>
        <dd className="mono">{chat.cwd || "none"}</dd>
        <dt>Messages</dt>
        <dd className="mono">{chat.message_count}</dd>
        {chat.last_active && (
          <>
            <dt>Last active</dt>
            <dd>{ago(chat.last_active)}</dd>
          </>
        )}
      </dl>
      <SplitLinks parent={thread.parent} chats={thread.children ?? []} />
      {writable && (
        <div className="actions">
          <Button size="sm" onClick={onMove}>
            Move to project
          </Button>
        </div>
      )}
    </div>
  );
}

// ── agents ───────────────────────────────────────────────────────────────────

function Subagents({ onOpen }: { onOpen: (artifact: Artifact) => void }) {
  const list = useResource(() => unwrap(api.GET("/api/subagents")), "subagents");
  const { reload, data } = list;
  // Read again when the socket says agent sessions changed; nothing here runs a timer.
  const changed = useApp((s) => s.widgets.agent?.updated_at);
  useEffect(() => {
    if (changed) reload();
  }, [changed, reload]);
  const head = (
    <div className="row spread">
      <h3 className="label">Subagents</h3>
      <Button tone="ghost" size="sm" busy={list.loading && !!data} onClick={reload}>
        Refresh
      </Button>
    </div>
  );
  if (list.error && !data) {
    return (
      <>
        {head}
        <ErrorState title="Could not reach Hermes for subagents." onRetry={reload}>
          {list.error}
        </ErrorState>
      </>
    );
  }
  if (!data) return <Skeleton lines={2} />;
  if (!data.subagents.length) {
    return (
      <>
        {head}
        <Empty>No subagents running.</Empty>
      </>
    );
  }
  return (
    <>
      {head}
      <ul className="list rows">
        {data.subagents.map((child) => (
          <li key={child.id} className="stack tight">
            <span>{child.goal || "No goal given"}</span>
            <span className="row spread">
              <span className="caption">
                {child.tool_count} tool calls{child.last_tool ? ` · last ${child.last_tool}` : ""}
              </span>
              <Button
                tone="ghost"
                size="sm"
                onClick={() =>
                  onOpen({
                    id: `output:${child.id}`,
                    kind: "output",
                    title: child.goal || "Subagent",
                    text: "",
                    subagent: child.id,
                  })
                }
              >
                Output
              </Button>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

function AgentsTab({
  current,
  onOpen,
}: {
  current: string | null;
  onOpen: (artifact: Artifact) => void;
}) {
  const allowed = useScope("approve");
  const approvals = useApp((s) => s.widgets.approvals?.data) as
    | { pending: ApprovalItem[] }
    | undefined;
  const agent = useApp((s) => s.widgets.agent?.data) as WidgetData["agent"] | null | undefined;
  const revision = useApp((s) => s.queueRevision);
  const queue = useResource(() => unwrap(api.GET("/api/queue")), "queue");
  const { reload } = queue;
  useEffect(() => {
    if (revision) reload();
  }, [revision, reload]);
  const others = approvals?.pending.filter((a) => a.session_id !== current) ?? [];
  const sessions = agent?.sessions ?? [];
  const counts = queue.data ? queueRows(queue.data.lanes, 0) : null;
  return (
    <div className="drawer-section stagger">
      <section className="group" aria-label="Approvals in other chats">
        <h3 className="label">Waiting for you</h3>
        {others.length ? (
          <ul className="list rows">
            {others.map((item) => (
              <li key={item.id} className="stack tight">
                <Link className="link truncate" to={chatHref(item.session_id, "default")}>
                  {item.session_title}
                </Link>
                <code className="mono tone-warning tinted command">{item.command}</code>
                {allowed && (
                  <span className="row-actions">
                    <Button size="sm" onClick={() => void decideApproval(item.id, "once")}>
                      Approve once
                    </Button>
                    <Button
                      tone="ghost"
                      size="sm"
                      onClick={() => void decideApproval(item.id, "deny")}
                    >
                      Deny
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <Empty>Nothing waiting in other chats.</Empty>
        )}
      </section>
      <section className="group" aria-label="Sessions at work">
        <h3 className="label">Sessions</h3>
        {sessions.length ? (
          <ul className="list rows">
            {sessions.map((session) => (
              <li key={session.id} className="stack tight">
                <span className="row">
                  <Tag tone={session.status === "waiting" ? "warning" : "brand"}>
                    {session.status}
                  </Tag>
                  <span className="caption truncate">{session.project}</span>
                </span>
                <Link className="truncate" to={chatHref(session.id, session.profile)}>
                  {session.title}
                </Link>
                {session.tool && <span className="mono faint">{session.tool}</span>}
              </li>
            ))}
          </ul>
        ) : (
          <Empty>No live sessions.</Empty>
        )}
      </section>
      <section className="group" aria-label="Subagents at work">
        <Subagents onOpen={onOpen} />
      </section>
      <section className="group" aria-label="Compute queue summary">
        <h3 className="label">Compute queue</h3>
        {counts ? (
          <span className="caption">
            {counts.running + counts.waiting
              ? `${counts.running} running · ${counts.waiting} waiting`
              : "Idle."}{" "}
            <Link to="/settings#models" className="link">
              detail
            </Link>
          </span>
        ) : queue.error ? (
          <ErrorState onRetry={reload}>{queue.error}</ErrorState>
        ) : (
          <Skeleton lines={1} />
        )}
      </section>
    </div>
  );
}

// ── memory ───────────────────────────────────────────────────────────────────

function MemoryTab() {
  const facts = useResource<FactList>(() => unwrap(api.GET("/api/facts")), "facts");
  if (facts.error) {
    return (
      <ErrorState title="Could not read what Sunny keeps." onRetry={facts.reload}>
        {facts.error}
      </ErrorState>
    );
  }
  if (!facts.data) return <Skeleton lines={5} />;
  if (!facts.data.facts.length) {
    return (
      <Empty
        action={
          <Link to="/debrief?mode=night" className="link">
            Open the night brain dump
          </Link>
        }
      >
        Nothing saved yet. The brain dump saves what you choose to keep.
      </Empty>
    );
  }
  return (
    <ul className="list rows stagger">
      {facts.data.facts.map((fact) => (
        <li key={fact.id} className="stack tight">
          <span>{fact.text}</span>
          <span className="caption">
            {fact.kind} · {shortDate(fact.day)}
          </span>
        </li>
      ))}
    </ul>
  );
}

// ── history ──────────────────────────────────────────────────────────────────

function HistoryTab({
  list,
  term,
  onTerm,
  selected,
  newChat,
}: {
  list: Resource<ChatList>;
  term: string;
  onTerm: (term: string) => void;
  selected: string | null;
  newChat: React.ReactNode;
}) {
  const writable = useScope("chat");
  const [search, setSearch] = useState(term);
  useEffect(() => {
    const timer = setTimeout(() => onTerm(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search, onTerm]);

  const pin = async (chat: ChatRow) => {
    const flip = (pinned: boolean) =>
      list.set((data) =>
        data
          ? {
              ...data,
              chats: data.chats
                .map((c) => (c.id === chat.id ? { ...c, pinned } : c))
                .sort((a, b) => Number(b.pinned) - Number(a.pinned)),
            }
          : data,
      );
    flip(!chat.pinned);
    try {
      await unwrap(
        api.PATCH("/api/chats/{chat_id}", {
          params: { path: { chat_id: chat.id } },
          body: { profile: chat.profile, pinned: !chat.pinned },
        }),
      );
    } catch (error) {
      flip(chat.pinned ?? false);
      report(error);
    }
  };

  return (
    <div className="drawer-section history">
      <div className="row">
        <input
          type="search"
          className="grow"
          placeholder="Search chats"
          aria-label="Search chats"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {newChat}
      </div>
      {list.error && (
        <ErrorState title="Could not load chats." onRetry={list.reload}>
          {list.error}
        </ErrorState>
      )}
      {!list.data && !list.error && <Skeleton lines={6} />}
      {list.data && list.data.chats.length === 0 && (
        <Empty>{term ? `No chats match “${term}”.` : "No chats outside a project."}</Empty>
      )}
      {list.data && (
        <VirtualList
          label="Chats"
          className="grow"
          estimate={56}
          items={list.data.chats}
          getKey={(c) => c.id}
          render={(chat) => (
            <div className="item" data-active={chat.id === selected || undefined}>
              <Link
                className="grow"
                aria-current={chat.id === selected ? "page" : undefined}
                to={chatHref(chat.id, chat.profile)}
              >
                <span className="truncate">{chat.title}</span>
                <span className="item-meta truncate">
                  {chat.profile} · {ago(chat.last_active)}
                </span>
              </Link>
              {writable && (
                <Button
                  tone="ghost"
                  size="sm"
                  className="pin"
                  aria-pressed={chat.pinned ?? false}
                  aria-label={`${chat.pinned ? "Unpin" : "Pin"} ${chat.title}`}
                  onClick={() => void pin(chat)}
                >
                  {chat.pinned ? "Pinned" : "Pin"}
                </Button>
              )}
            </div>
          )}
        />
      )}
    </div>
  );
}

// ── drawer ───────────────────────────────────────────────────────────────────

export function Drawer({
  tab,
  onTab,
  chat,
  list,
  term,
  onTerm,
  newChat,
  onOpen,
  onMove,
  onClose,
}: {
  tab: DrawerTab;
  onTab: (tab: DrawerTab) => void;
  /** The open chat, if any; without one there is no Context tab. */
  chat: { id: string; profile: string; thread: ChatThread | null | undefined } | null;
  list: Resource<ChatList>;
  term: string;
  onTerm: (term: string) => void;
  newChat: React.ReactNode;
  onOpen: (artifact: Artifact) => void;
  onMove: () => void;
  onClose: () => void;
}) {
  const tabs = TABS.filter((t) => chat || t.id !== "context");
  const shown = tabs.some((t) => t.id === tab) ? tab : "history";
  const arrows = (event: KeyboardEvent) => {
    const at = tabs.findIndex((t) => t.id === shown);
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!by) return;
    event.preventDefault();
    const next = tabs[(at + by + tabs.length) % tabs.length]!;
    onTab(next.id);
    document.getElementById(`drawer-tab-${next.id}`)?.focus();
  };
  return (
    <aside id="workspace-drawer" className="drawer enter-side" aria-label="Context">
      <div className="drawer-head">
        <div className="tabs" role="tablist" aria-label="Context drawer" onKeyDown={arrows}>
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`drawer-tab-${t.id}`}
              type="button"
              role="tab"
              className="tab"
              aria-selected={t.id === shown}
              aria-controls={`drawer-panel-${t.id}`}
              tabIndex={t.id === shown ? 0 : -1}
              onClick={() => onTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <Button
          tone="ghost"
          size="sm"
          className="drawer-close"
          title={`Hide the drawer (${MOD} .)`}
          aria-expanded
          aria-controls="workspace-drawer"
          onClick={onClose}
        >
          Hide
        </Button>
      </div>
      <div
        className="drawer-body"
        role="tabpanel"
        id={`drawer-panel-${shown}`}
        aria-labelledby={`drawer-tab-${shown}`}
        key={shown}
      >
        {shown === "context" && chat && <ContextTab thread={chat.thread} onMove={onMove} />}
        {shown === "agents" && <AgentsTab current={chat?.id ?? null} onOpen={onOpen} />}
        {shown === "memory" && <MemoryTab />}
        {shown === "history" && (
          <HistoryTab
            list={list}
            term={term}
            onTerm={onTerm}
            selected={chat?.id ?? null}
            newChat={newChat}
          />
        )}
      </div>
    </aside>
  );
}
