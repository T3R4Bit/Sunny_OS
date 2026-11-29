import { describe, expect, it } from "vitest";
import { expiryText } from "./expiry";

describe("key expiry", () => {
  it("says how long is left, or how long ago it ran out", () => {
    expect(expiryText(40)).toBe("in 40 days");
    expect(expiryText(1)).toBe("in 1 day");
    expect(expiryText(0)).toBe("expires today");
    expect(expiryText(-9)).toBe("expired 9 days ago");
  });
});
