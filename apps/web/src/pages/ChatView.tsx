/**
 * One conversation. Streaming tokens go into a separate small store that only the live message reads,
 * so the rest of the thread never re-renders.
 */
import {
  type ApprovalItem,
  type ChatMessage,
  type ChatThread,
  type FileList,
  type ToolCall,
  unwrap,
} from "@sunny-os/api";
import { Button, Empty, ErrorState, Skeleton, Tag, VirtualList } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { memo, type ReactNode, useEffect, useRef, useState } from "react";
import { api, confirmLink, decideApproval, report, useApp, useScope, watchChat } from "../lib/core";
import { useResource } from "../lib/hooks";
import { createStore, type Store, useStore } from "../lib/store";
import { SplitButton, SplitLinks } from "./ChatSplit";
import { ChatModel } from "./ModelPicker";

interface Live {
  active: boolean;
  text: string;
  tools: ToolCall[];
}

const IDLE: Live = { active: false, text: "", tools: [] };

type Item = { kind: "message"; message: ChatMessage } | { kind: "live" };

function ToolCard({ tool }: { tool: ToolCall }) {
  return (
    <details className="tool">
      <summary>
        <Tag tone={tool.status === "running" ? "brand" : "neutral"}>{tool.status}</Tag>
        <span className="mono">{tool.name}</span>
        <span className="mono faint truncate grow">{tool.context || tool.summary}</span>
        {tool.duration_ms != null && (
          <span className="mono faint">{(tool.duration_ms / 1000).toFixed(1)}s</span>
        )}
      </summary>
      <pre className="mono">{[tool.context, tool.summary].filter(Boolean).join("\n") || "—"}</pre>
    </details>
  );
}

const Message = memo(function Message({ message }: { message: ChatMessage }) {
  if (message.tool) return <ToolCard tool={message.tool} />;
  return (
    <div className="message" data-role={message.role}>
      <span className="label">
        {message.role === "assistant" ? "Sunny" : message.role === "user" ? "You" : message.role}
      </span>
      <Markdown text={message.text ?? ""} onLink={confirmLink} />
    </div>
  );
});

function LiveMessage({ store }: { store: Store<Live> }) {
  const live = useStore(store, (s) => s);
  if (!live.active) return null;
  return (
    <div className="stack">
      {live.tools.map((tool) => (
        <ToolCard key={tool.id} tool={tool} />
      ))}
      <div className="message" data-role="assistant" aria-live="polite">
        <span className="label">Sunny</span>
        {live.text ? (
          <Markdown text={live.text} onLink={confirmLink} />
        ) : (
          <span className="caption">Working…</span>
        )}
      </div>
    </div>
  );
}

export function Approval({ item }: { item: ApprovalItem }) {
  const allowed = useScope("approve");
  return (
    <div className="approval panel">
      <div className="row spread">
        <span className="panel-title">Approval needed</span>
        <span className="caption truncate">
          {item.project ?? "session"} · {item.session_title}
        </span>
      </div>
      <code className="mono tone-warning tinted command">{item.command}</code>
      {item.description && <div className="dim">{item.description}</div>}
      {allowed ? (
        <div className="actions">
          {(["once", "session", "always"] as const)
            .filter((choice) => item.choices.includes(choice))
            .map((choice) => (
              <Button
                key={choice}
                tone={choice === "once" ? "primary" : "secondary"}
                onClick={() => void decideApproval(item.id, choice)}
              >
                {choice === "once" ? "Approve once" : `Approve for ${choice}`}
              </Button>
            ))}
          <Button tone="danger" onClick={() => void decideApproval(item.id, "deny")}>
            Deny
          </Button>
        </div>
      ) : (
        <div className="caption">This device cannot approve.</div>
      )}
    </div>
  );
}

export default function ChatView({
  id,
  profile,
  actions,
  onSplit,
}: {
  id: string;
  profile: string;
  actions?: ReactNode;
  onSplit?: () => void;
}) {
  const writable = useScope("chat");
  const thread = useResource<ChatThread>(
    () =>
      unwrap(
        api.GET("/api/chats/{chat_id}", {
          params: { path: { chat_id: id }, query: { profile } },
        }),
      ),
    `thread:${profile}:${id}`,
  );
  const [added, setAdded] = useState<ChatMessage[]>([]);
  const live = useRef(createStore<Live>(IDLE)).current;
  const running = useStore(live, (s) => s.active);
  const counter = useRef(0);
  const approvals = useApp((s) => s.widgets.approvals?.data) as
    | { pending: ApprovalItem[] }
    | undefined;
  const mine = approvals?.pending.filter((a) => a.session_id === id) ?? [];

  useEffect(() => {
    const local = (extra: Partial<ChatMessage>): ChatMessage => ({
      id: `local-${++counter.current}`,
      role: "assistant",
      text: "",
      ...extra,
    });
    return watchChat(id, (delta) => {
      if (delta.kind === "start") live.set({ ...IDLE, active: true });
      else if (delta.kind === "delta") {
        live.set((s) => ({ active: true, text: s.text + (delta.text ?? "") }));
      } else if (delta.kind === "tool" && delta.tool) {
        const tool = delta.tool;
        live.set((s) => {
          const known = s.tools.find((t) => t.id === tool.id);
          const merged = known
            ? { ...known, ...tool, context: tool.context || known.context }
            : tool;
          return {
            active: true,
            tools: known
              ? s.tools.map((t) => (t.id === tool.id ? merged : t))
              : [...s.tools, merged],
          };
        });
      } else {
        const turn = live.get();
        const text = turn.text || delta.text || "";
        const done = turn.tools.map((tool) => local({ role: "tool", tool }));
        const reply =
          delta.kind === "error"
            ? [local({ role: "system", text: delta.text || "The turn failed." })]
            : text
              ? [local({ text })]
              : [];
        live.set(IDLE);
        setAdded((current) => [...current, ...done, ...reply]);
      }
    });
  }, [id, live]);

  const send = async (text: string, attachments: string[]) => {
    const optimistic: ChatMessage = {
      id: `local-${++counter.current}`,
      role: "user",
      text: [text, ...attachments.map((a) => `\`@${a}\``)].join("\n\n"),
    };
    setAdded((current) => [...current, optimistic]);
    live.set({ ...IDLE, active: true });
    try {
      await unwrap(
        api.POST("/api/chats/{chat_id}/messages", {
          params: { path: { chat_id: id } },
          body: { profile, text, attachments },
        }),
      );
      return true;
    } catch (error) {
      live.set(IDLE);
      setAdded((current) => current.filter((m) => m.id !== optimistic.id));
      report(error);
      return false;
    }
  };

  const items: Item[] = [
    ...[...(thread.data?.messages ?? []), ...added].map(
      (message): Item => ({ kind: "message", message }),
    ),
    { kind: "live" },
  ];

  return (
    <div className="chat">
      <header className="chat-head">
        <h2 className="truncate">{thread.data?.chat.title ?? "Chat"}</h2>
        <div className="row wrap">
          {running && writable && (
            <Button
              tone="danger"
              size="sm"
              onClick={() => {
                live.set(IDLE);
                unwrap(
                  api.POST("/api/chats/{chat_id}/interrupt", {
                    params: { path: { chat_id: id }, query: { profile } },
                  }),
                ).catch(report);
              }}
            >
              Stop
            </Button>
          )}
          {writable && thread.data && !thread.data.parent && items.length > 1 && (
            <SplitButton
              id={id}
              profile={profile}
              onSplit={(made) => {
                thread.set((current) => {
                  if (!current) return current;
                  const known = new Set(made.map((chat) => chat.id));
                  const kept = (current.children ?? []).filter((chat) => !known.has(chat.id));
                  return { ...current, children: [...kept, ...made] };
                });
                onSplit?.();
              }}
            />
          )}
          {writable && thread.data && (
            <ChatModel id={id} profile={profile} model={thread.data.model ?? ""} />
          )}
          {actions}
        </div>
      </header>
      <SplitLinks parent={thread.data?.parent} chats={thread.data?.children ?? []} />
      {thread.error && (
        <ErrorState title="Could not load this chat." onRetry={thread.reload}>
          {thread.error}
        </ErrorState>
      )}
      {!thread.data && !thread.error && <Skeleton lines={8} />}
      {thread.data && (
        <>
          {items.length === 1 && !running && <Empty>No messages in this session.</Empty>}
          <VirtualList
            label="Messages"
            className="grow thread"
            estimate={90}
            stickToEnd
            items={items}
            getKey={(item) => (item.kind === "live" ? "live" : item.message.id)}
            render={(item) =>
              item.kind === "live" ? (
                <LiveMessage store={live} />
              ) : (
                <Message message={item.message} />
              )
            }
          />
        </>
      )}
      {mine.map((item) => (
        <Approval key={item.id} item={item} />
      ))}
      {writable && thread.data && <Composer onSend={send} />}
    </div>
  );
}

function Composer({
  onSend,
}: {
  onSend: (text: string, attachments: string[]) => Promise<boolean>;
}) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<string[]>([]);
  const [picking, setPicking] = useState(false);

  const submit = async () => {
    const message = text.trim();
    if (!message) return;
    const files = attachments;
    setText("");
    setAttachments([]);
    if (!(await onSend(message, files))) {
      setText(message);
      setAttachments(files);
    }
  };

  return (
    <form
      className="composer"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {picking && (
        <FilePicker
          onClose={() => setPicking(false)}
          onPick={(path) => {
            setAttachments((current) => [...new Set([...current, path])]);
            setPicking(false);
          }}
        />
      )}
      {attachments.length > 0 && (
        <div className="row wrap">
          {attachments.map((path) => (
            <Button
              key={path}
              size="sm"
              aria-label={`Remove ${path.split("/").pop()}`}
              title="Remove attachment"
              onClick={() => setAttachments((c) => c.filter((p) => p !== path))}
            >
              <span className="mono">@{path.split("/").pop()}</span> ×
            </Button>
          ))}
        </div>
      )}
      <div className="row">
        <textarea
          className="grow"
          rows={2}
          aria-label="Message"
          placeholder="Message Sunny. @ attaches a server file."
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
            const before = text.slice(0, event.currentTarget.selectionStart);
            if (event.key === "@" && /(^|\s)$/.test(before)) {
              event.preventDefault();
              setPicking(true);
            }
          }}
        />
        <Button
          tone="ghost"
          title="Attach a server file"
          onClick={() => setPicking(!picking)}
          active={picking}
        >
          @
        </Button>
        <Button type="submit" tone="primary" disabled={!text.trim()}>
          Send
        </Button>
      </div>
    </form>
  );
}

function FilePicker({ onPick, onClose }: { onPick: (path: string) => void; onClose: () => void }) {
  const [path, setPath] = useState("");
  const files = useResource<FileList>(
    () => unwrap(api.GET("/api/files", { params: { query: { path } } })),
    `files:${path}`,
  );
  const current = files.data?.path ?? path;
  const parent = current.split("/").slice(0, -1).join("/");
  return (
    <div className="picker panel" role="listbox" aria-label="Server files">
      <div className="row spread">
        <span className="mono faint truncate">{current || "…"}</span>
        <Button tone="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      {files.error && <ErrorState onRetry={files.reload}>{files.error}</ErrorState>}
      {!files.data && !files.error && <Skeleton lines={4} />}
      <ul>
        {parent && (
          <li>
            <button type="button" onClick={() => setPath(parent)}>
              ../
            </button>
          </li>
        )}
        {files.data?.entries.map((entry) => (
          <li key={entry.path}>
            <button
              type="button"
              onClick={() => (entry.directory ? setPath(entry.path) : onPick(entry.path))}
            >
              {entry.name}
              {entry.directory ? "/" : ""}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
