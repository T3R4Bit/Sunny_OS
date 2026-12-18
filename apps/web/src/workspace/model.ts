/** The Sunny workspace's rules, free of React so they can be tested on their own. */
import type { ChatMessage, LinkStatus, ToolCall } from "@sunny-os/api";

// ── steps ────────────────────────────────────────────────────────────────────

export type Block =
  | { kind: "message"; message: ChatMessage }
  | { kind: "steps"; id: string; tools: ToolCall[] };

/** Tool calls in a row become one block of steps; everything else stays a message. */
export function groupMessages(messages: ChatMessage[]): Block[] {
  const blocks: Block[] = [];
  for (const message of messages) {
    if (message.tool) {
      const last = blocks.at(-1);
      if (last?.kind === "steps") last.tools.push(message.tool);
      else blocks.push({ kind: "steps", id: message.id, tools: [message.tool] });
    } else {
      blocks.push({ kind: "message", message });
    }
  }
  return blocks;
}

export const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/**
 * One line for a block of steps: what is running now, or what ran and how long it took.
 * `running` gives the elapsed time of a call that has not finished.
 */
export function stepsLabel(tools: ToolCall[], running?: (tool: ToolCall) => number): string {
  const live = tools.find((tool) => tool.status === "running");
  if (live) {
    const elapsed = running?.(live);
    return `Running ${live.name}${elapsed != null ? ` · ${seconds(elapsed)}` : ""}`;
  }
  const timed = tools.filter((tool) => tool.duration_ms != null);
  const total = timed.reduce((sum, tool) => sum + (tool.duration_ms ?? 0), 0);
  const time = timed.length ? ` · ${seconds(total)}` : "";
  if (tools.length === 1) return `${tools[0]!.name}${time}`;
  return `Ran ${tools.length} tools${time}`;
}

// ── artifacts ────────────────────────────────────────────────────────────────

export interface Artifact {
  id: string;
  kind: "code" | "table" | "tool" | "output";
  title: string;
  text: string;
  lang?: string;
  /** For "output": the subagent whose output is read when the pane opens. */
  subagent?: string;
}

/** A code block this long, or a table with this many rows, earns a place in the side pane. */
export const CODE_LINES = 8;
export const TABLE_ROWS = 4;

/** Long code blocks and tables in a reply, which can open beside the conversation. */
export function findArtifacts(text: string, messageId: string): Artifact[] {
  const found: Artifact[] = [];
  const fence = /```([\w+#.-]*)[^\n]*\n([\s\S]*?)```/g;
  let index = 0;
  for (const match of text.matchAll(fence)) {
    const lang = match[1] ?? "";
    const body = (match[2] ?? "").replace(/\n$/, "");
    const lines = body.split("\n").length;
    if (lines >= CODE_LINES) {
      found.push({
        id: `${messageId}:code:${index}`,
        kind: "code",
        lang,
        text: body,
        title: `${lang || "Code"} · ${lines} lines`,
      });
    }
    index += 1;
  }
  // Tables outside code blocks.
  const prose = text.replace(fence, "");
  const rows: string[] = [];
  let table = 0;
  const flush = () => {
    const isTable = rows.length > 1 && /^\|?\s*:?-{3,}/.test(rows[1]!.replace(/\s/g, ""));
    const count = rows.length - 2;
    if (isTable && count >= TABLE_ROWS) {
      found.push({
        id: `${messageId}:table:${table}`,
        kind: "table",
        text: rows.join("\n"),
        title: `Table · ${count} rows`,
      });
    }
    if (isTable) table += 1;
    rows.length = 0;
  };
  for (const line of prose.split("\n")) {
    if (line.trim().startsWith("|")) rows.push(line);
    else if (rows.length) flush();
  }
  if (rows.length) flush();
  return found;
}

/**
 * Text as a fenced code block, for the Markdown component. The fence is longer than any run of
 * backticks inside, so the text cannot close it early.
 */
export function fenced(text: string, lang = ""): string {
  const longest = Math.max(0, ...[...text.matchAll(/`+/g)].map((run) => run[0].length));
  const fence = "`".repeat(Math.max(3, longest + 1));
  return `${fence}${lang}\n${text}\n${fence}`;
}

export const toolArtifact = (tool: ToolCall): Artifact => ({
  id: `tool:${tool.id}`,
  kind: "tool",
  title: tool.name,
  text: [tool.context, tool.summary].filter(Boolean).join("\n\n") || "No output recorded.",
});

// ── assistant state ──────────────────────────────────────────────────────────

export type AssistantState =
  | "offline"
  | "listening"
  | "waiting"
  | "running"
  | "writing"
  | "speaking"
  | "thinking"
  | "error"
  | "background"
  | "idle";

export interface StateInput {
  link: LinkStatus;
  listening: boolean;
  /** This chat's turn: started, the text so far, and its tool calls. */
  live: { active: boolean; text: string; tools: ToolCall[] };
  /** Sunny's voice is saying this chat's reply. */
  speaking?: boolean;
  /** Approvals waiting for this chat. */
  waiting: number;
  /** The last turn ended in an error and nothing came after it. */
  failed: boolean;
  /** Other sessions or subagents at work. */
  background: number;
}

export interface StateView {
  state: AssistantState;
  label: string;
  /** Brand while Sunny is live, gold while it waits on you, red when something is wrong. */
  tone: "neutral" | "brand" | "warning" | "danger";
  /** Whether the edge moves: only while something is happening right now. */
  moving: boolean;
}

/** What Sunny is doing, in order of what matters most. */
export function assistantState(input: StateInput): StateView {
  const view = (
    state: AssistantState,
    label: string,
    tone: StateView["tone"],
    moving = false,
  ): StateView => ({ state, label, tone, moving });
  if (input.link !== "open") return view("offline", "Offline", "danger");
  if (input.listening) return view("listening", "Listening", "brand", true);
  if (input.waiting > 0) return view("waiting", "Waiting for you", "warning");
  const tool = input.live.active && input.live.tools.find((t) => t.status === "running");
  if (tool) return view("running", `Running ${tool.name}`, "brand", true);
  if (input.speaking) return view("speaking", "Speaking", "brand", true);
  if (input.live.active) {
    if (input.live.text) return view("writing", "Writing", "brand", true);
    return view("thinking", "Thinking", "brand", true);
  }
  if (input.failed) return view("error", "Last turn failed", "danger");
  if (input.background > 0) {
    const n = input.background;
    return view("background", `${n} background ${n === 1 ? "task" : "tasks"}`, "brand");
  }
  return view("idle", "Idle", "neutral");
}

// ── slash commands ───────────────────────────────────────────────────────────

export interface SlashCommand {
  name: string;
  hint: string;
  /** Needs an open chat. */
  inChat: boolean;
}

/** Each runs something the app already does; none is sent to Sunny as text. */
export const SLASH: SlashCommand[] = [
  { name: "new", hint: "Start a new chat", inChat: false },
  { name: "ask", hint: "Ask about Sunny OS itself", inChat: false },
  { name: "split", hint: "Split into linked chats", inChat: true },
  { name: "model", hint: "Change this chat's model", inChat: true },
  { name: "rename", hint: "Rename this chat", inChat: true },
  { name: "move", hint: "Move this chat to a project", inChat: true },
  { name: "stop", hint: "Stop the reply", inChat: true },
];

/** The commands that fit what is typed, or null when the text is not a command. */
export function matchSlash(text: string, inChat: boolean): SlashCommand[] | null {
  const typed = /^\/(\w*)$/.exec(text);
  if (!typed) return null;
  const word = typed[1]!.toLowerCase();
  return SLASH.filter((c) => (inChat || !c.inChat) && c.name.startsWith(word));
}

/** "/ask how do keys work" -> ["ask", "how do keys work"]. */
export function parseSlash(text: string): [string, string] | null {
  const match = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!match) return null;
  const name = match[1]!.toLowerCase();
  return SLASH.some((c) => c.name === name) ? [name, (match[2] ?? "").trim()] : null;
}
