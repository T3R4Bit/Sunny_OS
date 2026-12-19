import { describe, expect, it } from "vitest";
import type { Info, Row } from "./database";
import { bars, daysBetween, dragged, frame, onDay } from "./timeline";

const row = (title: string, props: Row["props"]): Row => ({
  path: title,
  title,
  icon: "",
  summary: "",
  props,
  created_at: "",
  updated_at: "",
});
const info = {
  columns: [
    { name: "From", kind: "date" },
    { name: "To", kind: "date" },
  ],
  views: [],
} as Info;

describe("timeline", () => {
  it("places rows with a first day, earliest first", () => {
    const rows = [
      row("late", { From: "2026-12-20", To: "2026-12-24" }),
      row("none", { To: "2026-12-24" }),
      row("timed", { From: "2026-12-18T15:00" }),
      row("backwards", { From: "2026-12-19", To: "2026-12-01" }),
    ];
    expect(bars(rows, info, "From", "To").map((b) => [b.row.title, b.from, b.to])).toEqual([
      ["timed", "2026-12-18", "2026-12-18"],
      ["backwards", "2026-12-19", "2026-12-19"],
      ["late", "2026-12-20", "2026-12-24"],
    ]);
  });

  it("moves both ends, and never turns a bar around", () => {
    const bar = { from: "2026-12-30", to: "2027-01-02" };
    expect(dragged(bar, 3, "move")).toEqual({ from: "2027-01-02", to: "2027-01-05" });
    expect(dragged(bar, -2, "start")).toEqual({ from: "2026-12-28", to: "2027-01-02" });
    expect(dragged(bar, 9, "start")).toEqual({ from: "2027-01-02", to: "2027-01-02" });
    expect(dragged(bar, -9, "end")).toEqual({ from: "2026-12-30", to: "2026-12-30" });
  });

  it("keeps a time, and counts days across summer time", () => {
    expect(onDay("2026-12-18T15:00", "2026-12-20")).toBe("2026-12-20T15:00");
    expect(onDay("", "2026-12-20")).toBe("2026-12-20");
    expect(daysBetween("2026-03-01", "2026-04-01")).toBe(31);
  });

  it("draws whole months around the day", () => {
    const days = frame("2026-12-18", "weeks");
    expect([days[0], days.at(-1)]).toEqual(["2026-11-01", "2027-02-28"]);
  });
});
