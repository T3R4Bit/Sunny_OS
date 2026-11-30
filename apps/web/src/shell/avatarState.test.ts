import type { WidgetState } from "@sunny-os/api";
import { describe, expect, it } from "vitest";
import { avatarState } from "./avatarState";

const widgets = (statuses: string[], pending = 0) =>
  ({
    agent: { data: { sessions: statuses.map((status) => ({ status })) } },
    approvals: { data: { pending: Array.from({ length: pending }, () => ({})) } },
  }) as unknown as Record<string, WidgetState>;

describe("avatarState", () => {
  it("puts not connected before everything", () => {
    expect(avatarState("closed" as never, "sleeping", widgets(["working"], 1))).toBe("offline");
  });
  it("puts what waits on you before sleep and work", () => {
    expect(avatarState("open", "sleeping", widgets(["working"], 1))).toBe("approval");
    expect(avatarState("open", "sleeping", widgets(["error"]))).toBe("error");
    expect(avatarState("open", "sleeping", widgets(["working"]))).toBe("sleeping");
    expect(avatarState("open", "cant_sleep", widgets([]))).toBe("cant-sleep");
  });
  it("shows work, then rest", () => {
    expect(avatarState("open", "awake", widgets(["idle", "working"]))).toBe("working");
    expect(avatarState("open", "waking", {})).toBe("awake");
  });
});
