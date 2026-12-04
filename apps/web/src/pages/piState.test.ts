import { describe, expect, it } from "vitest";
import { connected, outdated, waitingOn } from "./piState";

const asked = "2026-12-04T12:00:00Z";
const later = (minutes: number) => Date.parse(asked) + minutes * 60_000;

describe("pi update state", () => {
  it("lets an old request be tried again", () => {
    const state = { pending: "check", requested_at: asked };
    expect(waitingOn(state, later(29))).toBe(true);
    expect(waitingOn(state, later(31))).toBe(false);
    expect(waitingOn({ pending: null, requested_at: asked }, later(1))).toBe(false);
  });

  it("stops calling the updater connected once it goes quiet", () => {
    expect(connected(asked, later(4))).toBe(true);
    expect(connected(asked, later(6))).toBe(false);
    expect(connected(null, later(0))).toBe(false);
  });

  it("knows when the page it loaded is no longer the one served", () => {
    const loaded = ["/assets/index-a.js", "/assets/index-b.css", "/assets/lazy.js"];
    expect(outdated(["/assets/index-a.js", "/assets/index-b.css"], loaded)).toBe(false);
    expect(outdated(["/assets/index-new.js", "/assets/index-b.css"], loaded)).toBe(true);
    expect(outdated([], loaded)).toBe(false);
  });
});
