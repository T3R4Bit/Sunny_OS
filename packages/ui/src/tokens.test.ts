import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { color, glass, radius, space, tokens } from "../tokens";
import { toCssVariables } from "./css";

type Rgb = [number, number, number];

const hex = (value: string): Rgb =>
  [1, 3, 5].map((i) => Number.parseInt(value.slice(i, i + 2), 16)) as Rgb;

const paper = hex(color.text);

const over = (alpha: number, below: Rgb, above: Rgb = paper): Rgb =>
  below.map((c, i) => above[i]! * alpha + c * (1 - alpha)) as Rgb;

const alphaOf = (rgba: string) => Number.parseFloat(rgba.split(",")[3]!);

function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map((c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

const solids: Rgb[] = [
  hex(color.base),
  hex(color.baseLift),
  hex(color.solid),
  hex(color.solidRaised),
  hex(color.overlay),
];

/** Every surface text can sit on: the solids, panels over the lift, hover and selected rows. */
const grounds: Rgb[] = [
  ...solids,
  over(alphaOf(color.panelRaised), hex(color.baseLift)),
  over(alphaOf(color.hover), hex(color.solidRaised)),
  over(alphaOf(color.hover), hex(color.overlay)),
  over(alphaOf(color.highlight), hex(color.solid), hex(color.brand)),
];

describe("tokens", () => {
  it.each(["text", "textDim", "textFaint", "brandText", "warningText", "dangerText"] as const)(
    "%s meets WCAG AA on every ground",
    (name) => {
      for (const ground of grounds) {
        expect(contrast(hex(color[name]), ground)).toBeGreaterThanOrEqual(4.5);
      }
    },
  );

  it("accent marks meet the 3:1 minimum for graphics", () => {
    for (const name of ["brand", "warning", "danger"] as const) {
      expect(contrast(hex(color[name]), hex(color.base))).toBeGreaterThanOrEqual(3);
    }
  });

  it("text on a filled accent meets AA", () => {
    for (const name of ["brand", "warning", "danger"] as const) {
      expect(contrast(hex(color.onAccent), hex(color[name]))).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("a field's edge meets 3:1 on every solid ground", () => {
    for (const ground of solids) {
      expect(contrast(over(alphaOf(color.control), ground), ground)).toBeGreaterThanOrEqual(3);
    }
  });

  it("neutrals carry no blue", () => {
    for (const value of [
      color.base,
      color.baseLift,
      color.solid,
      color.solidRaised,
      color.overlay,
    ]) {
      const [r, , b] = hex(value);
      expect(b).toBeLessThanOrEqual(r);
    }
  });

  it("spacing sits on the 4 px grid", () => {
    for (const value of Object.values(space)) {
      expect(Number.parseInt(value, 10) % 4).toBe(0);
    }
  });

  it("keeps the glass rules", () => {
    expect(Number.parseInt(glass.blur, 10)).toBeGreaterThanOrEqual(16);
    expect(Number.parseInt(glass.blur, 10)).toBeLessThanOrEqual(24);
    for (const value of Object.values(radius)) {
      expect(Number.parseInt(value, 10)).toBeLessThanOrEqual(6);
    }
  });

  it("generated CSS is up to date", () => {
    const written = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
    expect(written.replace(/\r\n/g, "\n")).toBe(toCssVariables(tokens));
  });
});
