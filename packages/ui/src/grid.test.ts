import { describe, expect, it } from "vitest";
import { columnsFor, type GridItem, moveBefore, nudge, pack, reconcile, rowsOf } from "./grid";

const items: GridItem[] = [
  { id: "a", size: "M" },
  { id: "b", size: "L" },
  { id: "c", size: "S" },
  { id: "d", size: "S" },
];

describe("grid", () => {
  it("uses 12, 6 and 2 columns", () => {
    expect([columnsFor(1440), columnsFor(800), columnsFor(390)]).toEqual([12, 6, 2]);
  });

  it("packs without overlap inside the columns", () => {
    for (const columns of [12, 6, 2]) {
      const cells = new Set<string>();
      for (const p of pack(items, columns)) {
        expect(p.x + p.w).toBeLessThanOrEqual(columns);
        for (let x = p.x; x < p.x + p.w; x++) {
          for (let y = p.y; y < p.y + p.h; y++) {
            expect(cells.has(`${x},${y}`)).toBe(false);
            cells.add(`${x},${y}`);
          }
        }
      }
    }
  });

  it("fills one 12x3 screen with six tall and six wide widgets", () => {
    const sizes = "MMLLLLLLMMMM".split("") as ("M" | "L")[];
    const placed = pack(
      sizes.map((size, i) => ({ id: String(i), size })),
      12,
    );
    expect(rowsOf(placed)).toBe(3);
    expect(placed.reduce((n, p) => n + p.w * p.h, 0)).toBe(36);
  });

  it("reorders and skips hidden widgets when nudging", () => {
    expect(moveBefore(items, "d", "a").map((i) => i.id)).toEqual(["d", "a", "b", "c"]);
    const hidden = items.map((i) => (i.id === "b" ? { ...i, hidden: true } : i));
    expect(nudge(hidden, "c", -1).map((i) => i.id)).toEqual(["c", "a", "b", "d"]);
  });

  it("reconciles a stale saved layout", () => {
    const saved: GridItem[] = [
      { id: "b", size: "S" },
      { id: "gone", size: "M" },
      { id: "a", size: "S", hidden: true },
    ];
    const out = reconcile(saved, items, (id) => (id === "b" ? ["M", "L"] : ["S", "M", "L"]));
    expect(out.map((i) => `${i.id}:${i.size}`)).toEqual(["b:L", "a:S", "c:S", "d:S"]);
    expect(out[1]!.hidden).toBe(true);
  });
});
