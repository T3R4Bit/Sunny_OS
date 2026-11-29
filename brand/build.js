// Rebuilds every file in brand/svg and brand/png from the geometry below.
// Run from the repo root: node brand/build.js
// CHROMIUM_PATH overrides the browser Playwright uses to rasterise.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const here = import.meta.dirname;

// Same values as packages/ui/tokens.ts.
const color = { base: "#07080a", action: "#f7d101", sunny: "#2596be", white: "#e8ebf0" };

// The Slip, on a 1024 grid: radius 9u, each half moved 2u sideways, a 1u horizon (u = 32).
const TOP = "M288 496A288 288 0 0 1 864 496Z";
const BOTTOM = "M160 528A288 288 0 0 0 736 528Z";
const BOUNDS = "160 208 704 608";

// Redrawn for 16 and 32 px so the horizon lands on whole pixels.
const SMALL_TOP = "M3 7A6 6 0 0 1 15 7Z";
const SMALL_BOTTOM = "M1 9A6 6 0 0 0 13 9Z";

const halves = (top, bottom, a, b) =>
  `<path d="${a}" fill="${top}"/><path d="${b}" fill="${bottom}"/>`;
const mark = (top = color.action, bottom = color.sunny) => halves(top, bottom, TOP, BOTTOM);
const svg = (viewBox, body, title = "Sunny") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">\n  <title>${title}</title>\n  ${body}\n</svg>\n`;

// Wordmark: drawn from the same arcs and flat cuts as the mark, so it needs no font.
const letters = {
  s: "M100 14H32A18 18 0 0 0 32 50H68A18 18 0 0 1 68 86H0",
  u: "M14 0V50A36 36 0 0 0 86 50V0",
  n: "M14 100V50A36 36 0 0 1 86 50V100",
  y: "M14 0V50A36 36 0 0 0 86 50M86 0V100A36 36 0 0 1 50 136H20",
};
const word = (ink, x = 0) =>
  [..."sunny"]
    .map(
      (c, i) =>
        `<path transform="translate(${x + i * 122} 0)" d="${letters[c]}" fill="none" stroke="${ink}" stroke-width="28"/>`,
    )
    .join("");

// Mark scaled to the wordmark's x-height.
const lockup = (top, bottom, ink) =>
  `<g transform="scale(${100 / 608}) translate(-160 -208)">${mark(top, bottom)}</g>${word(ink, 160)}`;

const tile = (radius, body) =>
  `<rect width="1024" height="1024" rx="${radius}" fill="${color.base}"/>${body}`;
const smallBody = halves(color.action, color.sunny, SMALL_TOP, SMALL_BOTTOM);

const files = {
  "mark.svg": svg(BOUNDS, mark()),
  "mark-mono-dark.svg": svg(BOUNDS, mark(color.base, color.base)),
  "mark-mono-light.svg": svg(BOUNDS, mark(color.white, color.white)),
  "mark-small.svg": svg("0 0 16 16", smallBody),
  "favicon.svg": svg(
    "0 0 16 16",
    `<rect width="16" height="16" rx="3" fill="${color.base}"/>${smallBody}`,
  ),
  "icon.svg": svg("0 0 1024 1024", tile(224, mark())),
  "icon-square.svg": svg("0 0 1024 1024", tile(0, mark())),
  "wordmark.svg": svg("0 0 588 150", word(color.white)),
  "wordmark-dark.svg": svg("0 0 588 150", word(color.base)),
  "lockup.svg": svg("0 0 748 150", lockup(color.action, color.sunny, color.white)),
  "lockup-mono-dark.svg": svg("0 0 748 150", lockup(color.base, color.base, color.base)),
};

// [png name, source svg, size]
const rasters = [
  ...[1024, 512, 256, 192, 128, 64, 48].map((n) => [`icon-${n}.png`, "icon.svg", n]),
  ["icon-32.png", "favicon.svg", 32],
  ["icon-16.png", "favicon.svg", 16],
  ["icon-maskable-512.png", "icon-square.svg", 512],
  ["apple-touch-icon-180.png", "icon-square.svg", 180],
];

/** A Windows .ico whose entries are PNG images. */
function ico(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(([size, data], i) => {
    const at = 6 + i * 16;
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(data.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  return Buffer.concat([header, ...images.map(([, data]) => data)]);
}

async function main() {
  const out = (...p) => path.join(here, ...p);
  fs.mkdirSync(out("svg"), { recursive: true });
  fs.mkdirSync(out("png"), { recursive: true });
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(out("svg", name), body);

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const page = await browser.newPage();
  for (const [name, source, size] of rasters) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${files[source]}`,
    );
    await page.screenshot({ path: out("png", name), omitBackground: true });
  }
  await browser.close();

  const sizes = [16, 32, 48, 64, 128, 256];
  fs.writeFileSync(
    out("png", "sunny.ico"),
    ico(sizes.map((n) => [n, fs.readFileSync(out("png", `icon-${n}.png`))])),
  );
}

main();
