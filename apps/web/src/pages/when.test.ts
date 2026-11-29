import { describe, expect, it } from "vitest";
import { dayTime, until } from "./when";

// Local times, so the expectations hold in any zone.
const now = new Date(2026, 10, 10, 12, 0).getTime();
const at = (...parts: [number, number, number, number, number]) => new Date(...parts).toISOString();

describe("alarm times", () => {
  it("names near days and writes the time in 12-hour form", () => {
    expect(dayTime(at(2026, 10, 10, 19, 5), now)).toBe("Today at 7:05 PM");
    expect(dayTime(at(2026, 10, 11, 7, 0), now)).toBe("Tomorrow at 7:00 AM");
    expect(dayTime(at(2026, 10, 9, 0, 0), now)).toBe("Yesterday at 12:00 AM");
    expect(dayTime(at(2026, 10, 17, 12, 0), now)).toBe("Tue, Nov 17 at 12:00 PM");
    expect(dayTime(at(2027, 0, 2, 8, 0), now)).toBe("Sat, Jan 2 2027 at 8:00 AM");
  });

  it("says how far away it is", () => {
    expect(until(at(2026, 10, 10, 12, 0), now)).toBe("now");
    expect(until(at(2026, 10, 10, 12, 20), now)).toBe("in 20 min");
    expect(until(at(2026, 10, 10, 14, 15), now)).toBe("in 2 h 15 min");
    expect(until(at(2026, 10, 10, 11, 0), now)).toBe("1 h ago");
    expect(until(at(2026, 10, 13, 12, 0), now)).toBe("in 3 days");
  });
});
