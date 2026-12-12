import type { ChatMessage, ToolCall } from "@sunny-os/api";
import { describe, expect, it } from "vitest";
import {
  assistantState,
  fenced,
  findArtifacts,
  groupMessages,
  matchSlash,
  parseSlash,
  type StateInput,
  stepsLabel,
} from "./model";

const tool = (id: string, extra: Partial<ToolCall> = {}): ToolCall => ({
  id,
  name: `tool_${id}`,
  status: "done",
  context: "",
  summary: "",
  ...extra,
});

const message = (id: string, role: ChatMessage["role"], extra: Partial<ChatMessage> = {}) =>
  ({ id, role, text: id, ...extra }) as ChatMessage;

describe("steps", () => {
  it("folds tool calls in a row into one block", () => {
    const blocks = groupMessages([
      message("u1", "user"),
      message("t1", "tool", { tool: tool("a") }),
      message("t2", "tool", { tool: tool("b") }),
      message("a1", "assistant"),
      message("t3", "tool", { tool: tool("c") }),
    ]);
    expect(blocks.map((b) => (b.kind === "steps" ? b.tools.length : b.message.id))).toEqual([
      "u1",
      2,
      "a1",
      1,
    ]);
  });

  it("says what ran and for how long, or what is running", () => {
    expect(stepsLabel([tool("a", { name: "search_files", duration_ms: 1234 })])).toBe(
      "search_files · 1.2 s",
    );
    expect(
      stepsLabel([tool("a", { duration_ms: 1000 }), tool("b", { duration_ms: 3200 }), tool("c")]),
    ).toBe("Ran 3 tools · 4.2 s");
    expect(stepsLabel([tool("a"), tool("b")])).toBe("Ran 2 tools");
    expect(
      stepsLabel([tool("a"), tool("b", { name: "terminal", status: "running" })], () => 2500),
    ).toBe("Running terminal · 2.5 s");
  });
});

describe("artifacts", () => {
  const code = (lines: number) =>
    `\`\`\`ts\n${Array.from({ length: lines }, (_, i) => `line ${i}`).join("\n")}\n\`\`\``;

  it("keeps long code blocks and leaves short ones in the conversation", () => {
    const found = findArtifacts(`Here:\n${code(3)}\nand\n${code(10)}`, "m1");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ id: "m1:code:1", kind: "code", title: "ts · 10 lines" });
  });

  it("keeps tables with enough rows, and ignores pipes inside code", () => {
    const table = "| a | b |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |\n| 5 | 6 |\n| 7 | 8 |";
    const small = "| a |\n| --- |\n| 1 |";
    const fenced = `\`\`\`\n${table}\n\`\`\``;
    const found = findArtifacts(`${table}\n\ntext\n\n${small}\n\n${fenced}`, "m2");
    expect(found.map((a) => a.title)).toEqual(["Table · 4 rows"]);
  });
});

describe("fenced code", () => {
  it("uses a fence longer than any backticks inside", () => {
    expect(fenced("a = 1", "py")).toBe("```py\na = 1\n```");
    expect(fenced("see ```this``` and ````that````")).toMatch(/^`````\n[\s\S]*\n`````$/);
  });
});

describe("assistant state", () => {
  const base: StateInput = {
    link: "open",
    listening: false,
    live: { active: false, text: "", tools: [] },
    waiting: 0,
    failed: false,
    background: 0,
  };

  it("puts what matters most first", () => {
    expect(assistantState(base).state).toBe("idle");
    expect(assistantState({ ...base, background: 2 }).label).toBe("2 background tasks");
    expect(assistantState({ ...base, failed: true, background: 2 }).state).toBe("error");
    const live = { active: true, text: "", tools: [] };
    expect(assistantState({ ...base, live }).state).toBe("thinking");
    expect(assistantState({ ...base, live: { ...live, text: "Hi" } }).state).toBe("writing");
    const running = { ...live, tools: [tool("a", { name: "terminal", status: "running" })] };
    expect(assistantState({ ...base, live: running }).label).toBe("Running terminal");
    expect(assistantState({ ...base, live: running, waiting: 1 }).state).toBe("waiting");
    expect(assistantState({ ...base, listening: true, waiting: 1 }).state).toBe("listening");
    expect(assistantState({ ...base, link: "closed", listening: true }).state).toBe("offline");
  });

  it("moves the edge only while something happens now", () => {
    expect(assistantState({ ...base, background: 1 }).moving).toBe(false);
    expect(assistantState({ ...base, live: { active: true, text: "", tools: [] } }).moving).toBe(
      true,
    );
  });
});

describe("slash commands", () => {
  it("offers commands while the first word is typed", () => {
    expect(matchSlash("/", true)?.map((c) => c.name)).toContain("split");
    expect(matchSlash("/", false)?.map((c) => c.name)).toEqual(["new", "ask"]);
    expect(matchSlash("/sp", true)?.map((c) => c.name)).toEqual(["split"]);
    expect(matchSlash("/split now", true)).toBeNull();
    expect(matchSlash("hello", true)).toBeNull();
  });

  it("reads a command and what follows it", () => {
    expect(parseSlash("/ask how do keys work")).toEqual(["ask", "how do keys work"]);
    expect(parseSlash("/STOP")).toEqual(["stop", ""]);
    expect(parseSlash("/nothing")).toBeNull();
    expect(parseSlash("not a command")).toBeNull();
  });
});
