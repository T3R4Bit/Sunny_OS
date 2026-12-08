import { type ChatList, type ChatRow, unwrap } from "@sunny-os/api";
import { ago, Button, Dialog, Empty, ErrorState, Keys, Skeleton, VirtualList } from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, report, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { useHotkeys } from "../lib/hotkeys";
import { Link, navigate, useLocation } from "../lib/router";
import ChatView from "./ChatView";

export default function Chats() {
  const { path, query } = useLocation();
  const selected = path.startsWith("/chats/") ? decodeURIComponent(path.slice(7)) : null;
  const profile = query.get("profile") ?? "default";
  const writable = useScope("chat");
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const [creating, setCreating] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);
  const list = useResource<ChatList>(
    () => unwrap(api.GET("/api/chats", { params: { query: { q: term, limit: 100 } } })),
    `chats:${term}`,
  );
  const title = list.data?.chats.find((c) => c.id === selected)?.title ?? "";

  const create = async () => {
    if (creating) return;
    setCreating(true);
    try {
      const made = await unwrap(
        api.POST("/api/sessions", {
          body: { profile: "default", request_id: crypto.randomUUID() },
        }),
      );
      navigate(`/chats/${encodeURIComponent(made.id)}?profile=default`);
      list.reload();
    } catch (error) {
      report(error);
    } finally {
      setCreating(false);
    }
  };
  useHotkeys({ n: () => void create() }, writable);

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

  const newChat = writable && (
    <Button tone="primary" busy={creating} onClick={() => void create()}>
      New chat <Keys keys={["N"]} />
    </Button>
  );

  return (
    <div className="page full">
      <header className="page-head">
        <h1>Chats</h1>
        {newChat}
      </header>
      <div className="master" data-selected={selected ? "" : undefined}>
        <div className="panel master-list">
          <input
            type="search"
            placeholder="Search chats  /"
            aria-label="Search chats"
            data-search
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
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
                    to={`/chats/${encodeURIComponent(chat.id)}?profile=${chat.profile}`}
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
        <div className="panel master-detail">
          <Link to="/chats" className="link mobile-only">
            ← All chats
          </Link>
          {selected ? (
            <ChatView
              key={`${profile}:${selected}`}
              id={selected}
              profile={profile}
              onSplit={list.reload}
              actions={
                <ChatActions id={selected} profile={profile} title={title} onChange={list.reload} />
              }
            />
          ) : (
            <Empty action={newChat}>No chat selected. Pick one from the list.</Empty>
          )}
        </div>
      </div>
    </div>
  );
}

function ChatActions({
  id,
  profile,
  title,
  onChange,
}: {
  id: string;
  profile: string;
  title: string;
  onChange: () => void;
}) {
  const writable = useScope("chat");
  const [dialog, setDialog] = useState<"rename" | "move" | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const workspaces = useResource(
    () => unwrap(api.GET("/api/workspaces", { params: { query: { profile } } })),
    `workspaces:${profile}`,
  );
  if (!writable) return null;
  const submit = async () => {
    const params = { path: { chat_id: id } };
    setBusy(true);
    try {
      if (dialog === "rename") {
        await unwrap(
          api.PATCH("/api/chats/{chat_id}", { params, body: { profile, title: value.trim() } }),
        );
      } else {
        await unwrap(
          api.POST("/api/chats/{chat_id}/move", { params, body: { profile, cwd: value } }),
        );
        navigate("/chats", true);
      }
      setDialog(null);
      onChange();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button
        tone="ghost"
        size="sm"
        onClick={() => {
          setValue(title);
          setDialog("rename");
        }}
      >
        Rename
      </Button>
      <Button
        tone="ghost"
        size="sm"
        onClick={() => {
          setValue(workspaces.data?.items[0]?.path ?? "");
          setDialog("move");
        }}
      >
        Move to project
      </Button>
      {dialog && (
        <Dialog
          title={dialog === "rename" ? "Rename chat" : "Move to project"}
          onClose={() => setDialog(null)}
        >
          <form
            className="stack"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            {dialog === "rename" ? (
              <label className="field">
                Title
                <input
                  type="text"
                  aria-label="New title"
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                />
              </label>
            ) : workspaces.data?.items.length ? (
              <label className="field">
                Project
                <select value={value} onChange={(e) => setValue(e.target.value)}>
                  {workspaces.data.items.map((w) => (
                    <option key={w.path} value={w.path}>
                      {w.name} · {w.path}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <Empty>No projects in the {profile} profile.</Empty>
            )}
            <div className="actions">
              <Button type="submit" tone="primary" busy={busy} disabled={!value.trim()}>
                Save
              </Button>
              <Button tone="ghost" onClick={() => setDialog(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
