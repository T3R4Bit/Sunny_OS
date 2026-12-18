import { describe, expect, it } from "vitest";
import {
  addDays,
  addMinutes,
  addMonths,
  type CalendarEvent,
  eventClock,
  nextHour,
  onDay,
  placeDay,
  range,
} from "./calendar";

const event = (start: string, end: string, all_day = false): CalendarEvent => ({
  id: start + end,
  title: "x",
  start: `${start}:00-05:00`,
  end: `${end}:00-05:00`,
  source: "sunny",
  all_day,
});

describe("calendar days", () => {
  it("counts across a clock change, a leap day and a year", () => {
    expect(addDays("2026-03-07", 2)).toBe("2026-03-09");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-01");
  });

  it("shows whole weeks from Sunday", () => {
    expect(range("week", "2026-12-18")).toEqual({ start: "2026-12-13", days: 7 });
    expect(range("month", "2026-12-18")).toEqual({ start: "2026-11-29", days: 35 });
    expect(range("month", "2026-03-10")).toEqual({ start: "2026-03-01", days: 35 });
    expect(range("month", "2026-08-01")).toEqual({ start: "2026-07-26", days: 42 });
    expect(range("list", "2026-12-18").start).toBe("2026-12-18");
  });

  it("reads the owner's clock time whatever this device's timezone is", () => {
    expect(eventClock("2026-12-18T00:05:00+09:00")).toBe("12:05 AM");
    expect(eventClock("2026-12-18T13:30:00-05:00")).toBe("1:30 PM");
  });

  it("knows which days an event covers", () => {
    const trip = event("2026-12-18T00:00", "2026-12-20T00:00", true);
    expect(["17", "18", "19", "20"].map((d) => onDay(trip, `2026-12-${d}`))).toEqual([
      false,
      true,
      true,
      false,
    ]);
    const late = event("2026-12-18T23:00", "2026-12-19T01:00");
    expect(onDay(late, "2026-12-19")).toBe(true);
  });

  it("puts overlapping events side by side and others at full width", () => {
    const day = "2026-12-18";
    const placed = placeDay(
      [
        event(`${day}T09:00`, `${day}T11:00`),
        event(`${day}T10:00`, `${day}T12:00`),
        event(`${day}T11:00`, `${day}T11:30`),
        event(`${day}T13:00`, `${day}T13:00`),
        event("2026-12-17T22:00", `${day}T01:00`),
      ],
      day,
    );
    expect(placed.map((p) => [p.from, p.to, p.column, p.columns])).toEqual([
      [0, 60, 0, 1],
      [540, 660, 0, 2],
      [600, 720, 1, 2],
      [660, 690, 0, 2],
      [780, 804, 0, 1],
    ]);
  });

  it("offers a sensible time for a new event", () => {
    expect(nextHour("2026-12-18", new Date("2026-12-18T14:20"))).toBe("2026-12-18T15:00");
    expect(nextHour("2026-12-18", new Date("2026-12-18T23:20"))).toBe("2026-12-18T23:00");
    expect(nextHour("2026-12-19", new Date("2026-12-18T14:20"))).toBe("2026-12-19T09:00");
    expect(addMinutes("2026-12-31T23:30", 60)).toBe("2027-01-01T00:30");
  });
});
