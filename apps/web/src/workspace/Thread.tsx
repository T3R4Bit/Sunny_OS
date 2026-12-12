/** The conversation: turns, folded tool steps, the live reply, approvals and a way back down. */
import type { ApprovalItem, ChatMessage, ToolCall } from "@sunny-os/api";
import { Button, Empty, ErrorState, Skeleton, VirtualList } from "@sunny-os/ui";
import { Markdown } from "@sunny-os/ui/markdown";
import { memo, useCallback, useMemo, useState } from "react";
import { confirmLink, decideApproval, useScope } from "../lib/core";
import { useNow } from "../lib/hooks";
import { type Store, useStore } from "../lib/store";
import type { Conversation, Live } from "./conversation";
import {
  type Artifact,
  type Block,
  findArtifacts,
  groupMessages,
  seconds,
  stepsLabel,
  toolArtifact,
} from "./model";

type Open = (artifact: Artifact) => void;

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

function ToolStep({ tool, started, onOpen }: { tool: ToolCall; started?: number; onOpen: Open }) {
  const now = useNow(tool.status === "running" ? 200 : 60_000);
  const time =
    tool.duration_ms != null
      ? seconds(tool.duration_ms)
      : started != null
        ? seconds(Math.max(0, now - started))
        : "";
  return (
    <details className="tool" data-status={tool.status}>
      <summary>
        <span className="tool-mark" aria-hidden="true" />
        <span className="mono">{tool.name}</span>
        <span className="mono faint truncate grow">{tool.context || tool.summary}</span>
        {time && <span className="mono faint">{time}</span>}
      </summary>
      <pre className="mono">{[tool.context, tool.summary].filter(Boolean).join("\n") || "—"}</pre>
      <div className="tool-foot">
        <Button tone="ghost" size="sm" onClick={() => onOpen(toolArtifact(tool))}>
          Open beside
        </Button>
      </div>
    </details>
  );
}

/** Tool calls folded into one line that opens to the steps. */
function Steps({
  tools,
  started,
  onOpen,
}: {
  tools: ToolCall[];
  started?: Record<string, number>;
  onOpen: Open;
}) {
  const live = tools.some((tool) => tool.status === "running");
  const now = useNow(live ? 200 : 60_000);
  const label = stepsLabel(tools, (tool) => now - (started?.[tool.id] ?? now));
  return (
    <details className="steps" data-live={live || undefined}>
      <summary>
        <span className="steps-mark" aria-hidden="true" />
        <span className="mono">{label}</span>
      </summary>
      <ol className="steps-list stagger">
        {tools.map((tool) => (
          <li key={tool.id}>
            <ToolStep tool={tool} started={started?.[tool.id]} onOpen={onOpen} />
          </li>
        ))}
      </ol>
    </details>
  );
}

function ArtifactChips({ artifacts, onOpen }: { artifacts: Artifact[]; onOpen: Open }) {
  if (!artifacts.length) return null;
  return (
    <div className="row wrap">
      {artifacts.map((artifact) => (
        <button
          key={artifact.id}
          type="button"
          className="artifact-chip"
          onClick={() => onOpen(artifact)}
        >
          <span className="mono">{artifact.title}</span>
          <span className="caption">Open beside</span>
        </button>
      ))}
    </div>
  );
}

const ROLE: Record<ChatMessage["role"], string> = {
  user: "You",
  assistant: "Sunny",
  system: "Error",
  tool: "Tool",
};

const Turn = memo(function Turn({ message, onOpen }: { message: ChatMessage; onOpen: Open }) {
  const artifacts = useMemo(
    () => (message.role === "assistant" ? findArtifacts(message.text ?? "", message.id) : []),
    [message],
  );
  return (
    <div className="turn" data-role={message.role}>
      <span className="label">{ROLE[message.role]}</span>
      <Markdown text={message.text ?? ""} onLink={confirmLink} />
      <ArtifactChips artifacts={artifacts} onOpen={onOpen} />
    </div>
  );
});

function LiveTurn({ store, onOpen }: { store: Store<Live>; onOpen: Open }) {
  const live = useStore(store, (s) => s);
  if (!live.active) return null;
  const working = live.tools.some((tool) => tool.status === "running");
  return (
    <div className="stack">
      {live.tools.length > 0 && <Steps tools={live.tools} started={live.started} onOpen={onOpen} />}
      <div className="turn live" data-role="assistant" aria-live="polite">
        <span className="label">Sunny</span>
        {live.text ? (
          <Markdown text={live.text} onLink={confirmLink} />
        ) : (
          !working && (
            <div className="thinking">
              <Skeleton lines={3} />
            </div>
          )
        )}
      </div>
    </div>
  );
}

type Row = { kind: "block"; block: Block } | { kind: "live" };

export function Thread({
  conversation,
  approvals,
  onOpen,
}: {
  conversation: Conversation;
  approvals: ApprovalItem[];
  onOpen: Open;
}) {
  const { thread, messages, live, running } = conversation;
  const [atEnd, setAtEnd] = useState(true);
  const [pin, setPin] = useState(0);
  const rows: Row[] = useMemo(
    () => [
      ...groupMessages(messages).map((block): Row => ({ kind: "block", block })),
      { kind: "live" },
    ],
    [messages],
  );
  const onAtEnd = useCallback((end: boolean) => setAtEnd(end), []);

  if (thread.error) {
    return (
      <div className="thread-state">
        <ErrorState title="Could not load this chat." onRetry={thread.reload}>
          {thread.error}
        </ErrorState>
      </div>
    );
  }
  if (!thread.data) {
    return (
      <div className="thread-state">
        <Skeleton lines={8} />
      </div>
    );
  }
  return (
    <div className="thread-wrap">
      {rows.length === 1 && !running && (
        <div className="thread-state">
          <Empty>No messages in this chat yet.</Empty>
        </div>
      )}
      <VirtualList
        label="Messages"
        className="thread"
        estimate={96}
        stickToEnd
        onAtEnd={onAtEnd}
        pin={pin}
        items={rows}
        getKey={(row) =>
          row.kind === "live"
            ? "live"
            : row.block.kind === "steps"
              ? `steps:${row.block.id}`
              : row.block.message.id
        }
        render={(row) => (
          <div className="thread-row">
            {row.kind === "live" ? (
              <LiveTurn store={live} onOpen={onOpen} />
            ) : row.block.kind === "steps" ? (
              <Steps tools={row.block.tools} onOpen={onOpen} />
            ) : (
              <Turn message={row.block.message} onOpen={onOpen} />
            )}
          </div>
        )}
      />
      {approvals.length > 0 && (
        <div className="thread-approvals">
          {approvals.map((item) => (
            <Approval key={item.id} item={item} />
          ))}
        </div>
      )}
      {!atEnd && (
        <Button className="jump" size="sm" onClick={() => setPin((n) => n + 1)}>
          {running ? "Jump to the reply" : "Jump to latest"}
        </Button>
      )}
    </div>
  );
}
