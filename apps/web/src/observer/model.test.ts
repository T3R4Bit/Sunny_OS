import type { AgentEvent } from "@parhelion/api";
import { describe, expect, it } from "vitest";
import log from "../../../core/src/parhelion_core/fixtures/events.fixture.json";
import { LIMITS, ObserverModel, pulseWeight } from "./model";

let n = 0;
const event = (type: AgentEvent["type"], extra: Partial<AgentEvent> = {}): AgentEvent => ({
  id: `e${++n}`,
  ts: new Date(0).toISOString(),
  type,
  node: "p",
  project: "p",
  profile: "default",
  session_id: "s",
  action: type,
  ...extra,
});

describe("ObserverModel", () => {
  it("opens a segment per session and pulses by call duration", () => {
    const model = new ObserverModel();
    model.apply(event("session_start"), 0);
    expect(model.place(800, 600)[0]!.active).toBe(true);
    model.apply(event("tool_start", { ref: "c" }), 0);
    model.apply(event("tool_end", { ref: "c", duration_ms: 200 }), 10);
    model.apply(event("tool_start", { ref: "d" }), 20);
    model.apply(event("tool_end", { ref: "d", duration_ms: 30_000 }), 30);
    const [short, long] = model.pulses;
    expect(long!.weight).toBeGreaterThan(short!.weight);
    expect(long!.travel).toBeGreaterThan(short!.travel);
    expect(pulseWeight(1)).toBe(0);
    model.apply(event("session_end"), 40);
    expect(model.place(800, 600)[0]!.active).toBe(false);
  });

  it("holds the approval pulse until it is resolved", () => {
    const model = new ObserverModel();
    model.apply(event("approval", { ref: "a" }), 0);
    expect(model.place(800, 600)[0]!.waiting).toBe(true);
    model.prune(3_600_000);
    expect(model.approvals.size).toBe(1);
    model.apply(event("approval_resolved", { ref: "a" }), 1);
    expect(model.place(800, 600)[0]!.waiting).toBe(false);
  });

  it("shows no flashes while sleeping", () => {
    const model = new ObserverModel();
    model.sleeping = true;
    for (const type of ["tool_end", "error", "commit"] as const) model.apply(event(type), 0);
    expect(model.pulses).toHaveLength(0);
    expect(model.bursts).toHaveLength(0);
    expect(model.ticker).toHaveLength(3);
  });

  it("keeps six ticker lines, ignores repeats and caps particles on the Pi", () => {
    const model = new ObserverModel(true);
    const first = event("tool_end");
    model.apply(first, 0);
    model.apply(first, 0);
    expect(model.ticker).toHaveLength(1);
    for (let i = 0; i < 60; i++) model.apply(event("tool_end"), i);
    expect(model.ticker).toHaveLength(6);
    expect(model.pulses.length).toBeLessThanOrEqual(LIMITS.lite.pulses);
  });

  it("replays the recorded fixture log into a finite scene", () => {
    const model = new ObserverModel();
    for (const entry of log as unknown as (Partial<AgentEvent> & { t: number })[]) {
      const run_at = entry.type === "job_scheduled" ? new Date(100_000).toISOString() : undefined;
      model.apply(
        event(entry.type!, {
          ...entry,
          node: entry.project!,
          session_id: (entry as { session?: string }).session ?? null,
          ...(run_at ? { run_at } : {}),
        }),
        entry.t * 1000,
      );
    }
    const scene = model.scene(64_000, 1280, 720);
    expect(scene.nodes.length).toBe(5);
    expect(JSON.stringify(scene)).not.toContain("null,");
    for (const shape of scene.shapes) {
      for (const value of Object.values(shape)) {
        if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
      }
    }
  });
});
