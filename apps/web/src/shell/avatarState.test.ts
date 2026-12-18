import type { AgentEvent, WidgetState } from "@sunny-os/api";
import { describe, expect, it } from "vitest";
import { avatarState } from "./avatarState";

const widgets = (statuses: string[], pending = 0) =>
  ({
    agent: { data: { sessions: statuses.map((status) => ({ status })) } },
    approvals: { data: { pending: Array.from({ length: pending }, () => ({})) } },
  }) as unknown as Record<string, WidgetState>;

const events = (...seen: [AgentEvent["type"], string?][]) =>
  seen.map(([type, session_id = "a"]) => ({ type, session_id }) as AgentEvent);

describe("avatarState", () => {
  it("puts not connected before everything", () => {
    const link = "closed" as never;
    expect(avatarState(link, "sleeping", widgets(["working"], 1), [])).toBe("offline");
  });
  it("puts what waits on you before sleep and work", () => {
    const broke = events(["session_start"], ["error"]);
    expect(avatarState("open", "sleeping", widgets(["working"], 1), broke)).toBe("approval");
    expect(avatarState("open", "sleeping", widgets(["idle"]), broke)).toBe("error");
    expect(avatarState("open", "sleeping", widgets(["working"]), [])).toBe("sleeping");
    expect(avatarState("open", "cant_sleep", widgets([]), [])).toBe("cant-sleep");
  });
  it("speaks over everything but what waits on you", () => {
    const broke = events(["session_start"], ["error"]);
    expect(avatarState("open", "sleeping", widgets(["working"]), broke, true)).toBe("speaking");
    expect(avatarState("open", "awake", widgets([], 1), [], true)).toBe("approval");
  });
  it("shows work, including a reply being written, then rest", () => {
    expect(avatarState("open", "awake", widgets(["idle", "working"]), [])).toBe("working");
    expect(avatarState("open", "awake", widgets(["streaming"]), [])).toBe("working");
    expect(avatarState("open", "waking", {}, [])).toBe("awake");
  });
  it("keeps a failure until something newer happens", () => {
    const shown = (...seen: Parameters<typeof events>) =>
      avatarState("open", "awake", {}, events(...seen));
    expect(shown(["error"], ["tool_end"])).toBe("error");
    expect(shown(["error"], ["tool_start", "b"])).toBe("error");
    expect(shown(["error"], ["tool_start"])).toBe("awake");
    expect(shown(["error"], ["session_start", "b"])).toBe("awake");
    expect(shown(["error"], ["tool_start"], ["error", "b"])).toBe("error");
  });
});
