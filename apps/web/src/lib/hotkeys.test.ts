import { describe, expect, it } from "vitest";
import { chords, GO_KEYS, goKeys, isTyping, keyName } from "./hotkeys";

const press = (
  key: string,
  extra: Partial<Record<"ctrlKey" | "metaKey" | "altKey", boolean>> = {},
) => keyName({ key, ctrlKey: false, metaKey: false, altKey: false, ...extra });

describe("hotkeys", () => {
  it("reads plain keys and ignores modified ones", () => {
    expect(press("G")).toBe("g");
    expect(press("?")).toBe("?");
    expect(press("k", { ctrlKey: true })).toBeNull();
    expect(press("k", { metaKey: true })).toBeNull();
    expect(press("Enter")).toBeNull();
  });

  it("matches a two-key chord within the time limit", () => {
    const match = chords(1000);
    const known = ["g d", "g c", "n", "?"];
    expect(match("g", known, 0)).toBeNull();
    expect(match("d", known, 400)).toBe("g d");
    expect(match("n", known, 500)).toBe("n");
  });

  it("drops a chord that waited too long, and lets a wrong second key start over", () => {
    const match = chords(1000);
    const known = ["g d", "n"];
    expect(match("g", known, 0)).toBeNull();
    expect(match("d", known, 2000)).toBeNull();
    expect(match("g", known, 3000)).toBeNull();
    expect(match("n", known, 3100)).toBe("n");
  });

  it("does nothing while typing in a field", () => {
    const inField = { closest: (selector: string) => (selector.includes("input") ? {} : null) };
    expect(isTyping(inField as unknown as EventTarget)).toBe(true);
    expect(isTyping({ closest: () => null } as unknown as EventTarget)).toBe(false);
    expect(isTyping(null)).toBe(false);
  });

  it("gives every page its own go-to key", () => {
    const keys = Object.values(GO_KEYS);
    expect(new Set(keys).size).toBe(keys.length);
    expect(goKeys("/chats")).toEqual(["G", "C"]);
    expect(goKeys("/kiosk")).toBeNull();
  });
});
