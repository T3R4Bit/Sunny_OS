import { type ChatList, type ChatRow, unwrap } from "@sunny-os/api";
import { ago, Button, Dialog, Empty, Skeleton, VirtualList } from "@sunny-os/ui";
import { useEffect, useState } from "react";
import { api, report, useScope } from "../lib/core";
import { useResource } from "../lib/hooks";
import { Link, navigate, useLocation } from "../lib/router";
import ChatView from "./ChatView";

export default function Chats() {
  const { path, query } = useLocation();
  const selected = path.startsWith("/chats/") ? decodeURIComponent(path.slice(7)) : null;
  const profile = query.get("profile") ?? "default";
  const writable = useScope("chat");
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim()), 200);
    return () => clearTimeout(timer);
  }, [search]);
  const list = useResource<ChatList>(
    () => unwrap(api.GET("/api/chats", { params: { query: { q: term, limit: 100 } } })),
    `chats:${term}`,
  );

  const create = async () => {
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
    }
  };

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
    <div className="page full">
      <header className="page-head">
        <h1>Chats</h1>
        {writable && (
          <Button tone="action" onClick={() => void create()}>
            New chat
          </Button>
        )}
      </header>
      <div className="master" data-selected={selected ? "" : undefined}>
        <div className="panel master-list">
          <input
            type="search"
            placeholder="Search chats"
            aria-label="Search chats"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {list.error && <Empty>{list.error}</Empty>}
          {!list.data && !list.error && <Skeleton lines={6} />}
          {list.data && list.data.chats.length === 0 && (
            <Empty>{term ? "No chats match." : "No chats outside a project."}</Empty>
          )}
          {list.data && (
            <VirtualList
              label="Chats"
              className="grow"
              estimate={52}
              items={list.data.chats}
              getKey={(c) => c.id}
              render={(chat) => (
                <div className="item" data-active={chat.id === selected || undefined}>
                  <Link
                    className="grow"
                    to={`/chats/${encodeURIComponent(chat.id)}?profile=${chat.profile}`}
                  >
                    <span className="truncate">{chat.title}</span>
                    <span className="mono faint truncate">
                      {chat.profile} · {ago(chat.last_active)}
                    </span>
                  </Link>
                  {writable && (
                    <Button
                      tone="ghost"
                      active={chat.pinned ?? false}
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
          {selected ? (
            <ChatView
              key={`${profile}:${selected}`}
              id={selected}
              profile={profile}
              onSplit={list.reload}
              actions={<ChatActions id={selected} profile={profile} onChange={list.reload} />}
            />
          ) : (
            <Empty>No chat selected.</Empty>
          )}
        </div>
      </div>
    </div>
  );
}

function ChatActions({
  id,
  profile,
  onChange,
}: {
  id: string;
  profile: string;
  onChange: () => void;
}) {
  const writable = useScope("chat");
  const [dialog, setDialog] = useState<"rename" | "move" | null>(null);
  const [value, setValue] = useState("");
  const workspaces = useResource(
    () => unwrap(api.GET("/api/workspaces", { params: { query: { profile } } })),
    `workspaces:${profile}`,
  );
  if (!writable) return null;
  const submit = async () => {
    const params = { path: { chat_id: id } };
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
    }
  };
  return (
    <>
      <Button
        onClick={() => {
          setValue("");
          setDialog("rename");
        }}
      >
        Rename
      </Button>
      <Button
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
              <input
                type="text"
                aria-label="New title"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            ) : workspaces.data?.items.length ? (
              <select aria-label="Project" value={value} onChange={(e) => setValue(e.target.value)}>
                {workspaces.data.items.map((w) => (
                  <option key={w.path} value={w.path}>
                    {w.name} · {w.path}
                  </option>
                ))}
              </select>
            ) : (
              <Empty>No projects in the {profile} profile.</Empty>
            )}
            <div className="row">
              <Button type="submit" tone="action" disabled={!value.trim()}>
                Save
              </Button>
              <Button onClick={() => setDialog(null)}>Cancel</Button>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}
