import { describe, expect, it } from "vitest";
import { queueRows } from "./queueRows";

const item = (kind: string) => ({ kind, priority: "now" as const, since: "2026-11-30T00:00:00Z" });

describe("queueRows", () => {
  it("lists running work before waiting work, and counts all of it", () => {
    const found = queueRows(
      [
        { name: "model", slots: 1, running: [item("a")], waiting: [item("b")] },
        { name: "speech", slots: 1, running: [item("c")], waiting: [] },
      ],
      2,
    );
    expect(found.rows.map((row) => row.kind)).toEqual(["a", "c"]);
    expect([found.running, found.waiting]).toEqual([2, 1]);
  });
});
