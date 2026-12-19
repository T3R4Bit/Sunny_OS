import { describe, expect, it } from "vitest";
import { gainFor } from "./level";

const tone = (loud: number, length = 48_000) =>
  Float32Array.from({ length }, (_, i) => loud * Math.sin(i / 10));

describe("the level of speech", () => {
  it("brings a quiet and a loud voice to the same level", () => {
    expect(0.08 * gainFor(tone(0.08))).toBeCloseTo(0.3 * gainFor(tone(0.3)), 3);
    expect(gainFor(tone(0.08))).toBeGreaterThan(1);
    expect(gainFor(tone(0.3))).toBeLessThan(1);
  });

  it("does not count pauses, which would make a slow sentence louder", () => {
    const slow = new Float32Array(20 * 2048);
    slow.set(tone(0.1, 10 * 2048));
    expect(gainFor(slow)).toBeCloseTo(gainFor(tone(0.1, 10 * 2048)), 5);
  });

  it("leaves silence alone and never turns noise up without end", () => {
    expect(gainFor(new Float32Array(0))).toBe(1);
    expect(gainFor(new Float32Array(4096))).toBe(1);
    expect(gainFor(tone(0.01))).toBe(4);
  });
});
