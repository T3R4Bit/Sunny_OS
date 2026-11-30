// Rebuilds every file in brand/svg and brand/png, and the app's own icons, from the geometry below.
// Run from the repo root: node brand/build.js
// CHROMIUM_PATH overrides the browser Playwright uses to rasterise.
import fs from "node:fs";
import path from "node:path";
import { chromium } from "@playwright/test";

const here = import.meta.dirname;

// Paper Sunrise.
const color = { orange: "#ee6a2c", paper: "#f4ede1", navy: "#23365c" };

// The S, on a 1024 grid: two half rounds and flat cuts, slanted 16 degrees.
const S =
  "M712 162H494.5A217.5 217.5 0 0 0 494.5 597H529.5A47.5 47.5 0 0 1 529.5 692H312V862H529.5A217.5 217.5 0 0 0 529.5 427H494.5A47.5 47.5 0 0 1 494.5 332H712Z";
const SLANT = "translate(512 512) skewX(-16) scale(0.86) translate(-512 -512)";

// The orbit: an ellipse rising 14 degrees to the right, with the dot sitting on it.
const orbit = { cx: 512, cy: 411, rx: 392, ry: 100, tilt: 14 };
const DOT_AT = 0.4;
// width: the line. r: the dot. gap: from the line's end to the dot. clear: from the middle of
// the line to the S on each side. The small weight is for 32 px and under, where the full one fades.
const FULL = { width: 30, r: 72, gap: 24, clear: 32 };
const SMALL = { width: 66, r: 92, gap: 30, clear: 64 };

/** The point on the orbit at ellipse angle t, in radians. */
function point(t) {
  const a = (-orbit.tilt * Math.PI) / 180;
  const x = orbit.rx * Math.cos(t);
  const y = orbit.ry * Math.sin(t);
  return [
    orbit.cx + x * Math.cos(a) - y * Math.sin(a),
    orbit.cy + x * Math.sin(a) + y * Math.cos(a),
  ];
}
const xy = (t) =>
  point(t)
    .map((n) => n.toFixed(1))
    .join(" ");
const dot = point(DOT_AT);

const arcTo = (t) => `A${orbit.rx} ${orbit.ry} ${-orbit.tilt} 0 1 ${xy(t)}`;
const PLACE = `translate(${orbit.cx} ${orbit.cy}) rotate(${-orbit.tilt})`;

/** The two halves of the line, and the slice of the S it needs, for one weight. */
function shapes({ width, r, gap, clear }) {
  // The line starts a fixed gap below the dot, so it leads to it without touching.
  let start = DOT_AT;
  const reach = r + gap + width / 2;
  while (Math.hypot(point(start)[0] - dot[0], point(start)[1] - dot[1]) < reach) start += 0.001;
  // Front: from the dot round to the far left. Back: carries on behind the S.
  const front = `M${xy(start)}${arcTo(Math.PI)}`;
  const { rx, ry } = orbit;
  return {
    front,
    whole: `${front}${arcTo(1.5 * Math.PI)}`,
    slice: `M${-rx - clear} 0A${rx + clear} ${ry + clear} 0 0 0 ${rx + clear} 0A${rx + clear} ${ry - clear} 0 0 1 ${-rx - clear} 0Z`,
  };
}

const line = (d, ink, width) =>
  `<path class="ring" d="${d}" fill="none" stroke="${ink}" stroke-width="${width}" stroke-linecap="round"/>`;
const mask = (id, body) =>
  `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="1024" height="1024"><rect width="1024" height="1024" fill="#fff"/>${body}</mask>`;

/**
 * The mark. Nothing is painted in the ground colour, so it works on any ground.
 * In one ink the back of the ring also needs a gap where it meets the S.
 */
function mark({ s, ring, spot }, id, weight = FULL) {
  const { front, whole, slice } = shapes(weight);
  const back = line(whole, ring, weight.width);
  const behind =
    s === ring
      ? `${mask(
          `${id}-b`,
          `<path d="${S}" transform="${SLANT}" fill="#000" stroke="#000" stroke-width="44"/>`,
        )}<g mask="url(#${id}-b)">${back}</g>`
      : back;
  return (
    `<g transform="translate(-18 0)">` +
    behind +
    mask(`${id}-f`, `<path transform="${PLACE}" d="${slice}" fill="#000"/>`) +
    `<g mask="url(#${id}-f)"><path d="${S}" transform="${SLANT}" fill="${s}"/></g>` +
    line(front, ring, weight.width) +
    `<circle cx="${dot[0].toFixed(1)}" cy="${dot[1].toFixed(1)}" r="${weight.r}" fill="${spot}"/></g>`
  );
}

const inks = {
  tile: { s: color.paper, ring: color.navy, spot: color.paper },
  onLight: { s: color.orange, ring: color.navy, spot: color.orange },
  onDark: { s: color.paper, ring: color.orange, spot: color.paper },
  navy: { s: color.navy, ring: color.navy, spot: color.navy },
  paper: { s: color.paper, ring: color.paper, spot: color.paper },
};

// The small drawing is the same mark with a heavier line, filling a little more of its tile.
const small = (set, id) =>
  `<g transform="translate(512 512) scale(1.07) translate(-512 -512)">${mark(set, id, SMALL)}</g>`;

const svg = (viewBox, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">\n  <title>Sunny</title>\n  ${body}\n</svg>\n`;
const tile = (radius, body, ground = color.orange) =>
  `<rect class="tile" width="1024" height="1024" rx="${radius}" fill="${ground}"/>${body}`;
// Light mode is the orange tile. Dark mode is a navy tile with the line in orange.
const dark = (radius, body) => tile(radius, body, color.navy);
// For the web mark, which follows the system setting by itself.
const FOLLOW = `<style>@media (prefers-color-scheme: dark) { .tile { fill: ${color.navy} } .ring { stroke: ${color.orange} } }</style>`;
// Platforms that cut their own corners also crop inwards, so the mark shrinks to stay inside.
const inset = (body) =>
  `<g transform="translate(512 512) scale(0.9) translate(-512 -512)">${body}</g>`;

// The mark's own bounds, without a tile.
const BOUNDS = "88 196 848 632";

// Wordmark: the same half rounds, flat cuts and slant as the icon, so it needs no font.
const letters = {
  s: "M100 14H32A18 18 0 0 0 32 50H68A18 18 0 0 1 68 86H0",
  u: "M14 0V50A36 36 0 0 0 86 50V0",
  n: "M14 100V50A36 36 0 0 1 86 50V100",
  y: "M14 0V50A36 36 0 0 0 86 50M86 0V100A36 36 0 0 1 50 136H20",
};
const word = (ink, x = 0) =>
  `<g transform="translate(${x + 44} 0) skewX(-16)">${[..."sunny"]
    .map(
      (c, i) =>
        `<path transform="translate(${i * 124} 0)" d="${letters[c]}" fill="none" stroke="${ink}" stroke-width="30"/>`,
    )
    .join("")}</g>`;

// Mark beside the name, its S centred on the x-height.
const lockup = (set, ink, id) =>
  `<g transform="translate(0 50) scale(0.22) translate(-88 -512)">${mark(set, id)}</g>${word(ink, 210)}`;

const files = {
  "icon.svg": svg("0 0 1024 1024", tile(224, mark(inks.tile, "i"))),
  "icon-square.svg": svg("0 0 1024 1024", tile(0, inset(mark(inks.tile, "q")))),
  "favicon.svg": svg("0 0 1024 1024", tile(224, small(inks.tile, "f"))),
  "icon-dark.svg": svg("0 0 1024 1024", dark(224, mark(inks.onDark, "k"))),
  "icon-dark-square.svg": svg("0 0 1024 1024", dark(0, inset(mark(inks.onDark, "kq")))),
  "favicon-dark.svg": svg("0 0 1024 1024", dark(224, small(inks.onDark, "kf"))),
  "mark.svg": svg(BOUNDS, mark(inks.onLight, "l")),
  "mark-dark-ground.svg": svg(BOUNDS, mark(inks.onDark, "d")),
  "mark-mono-navy.svg": svg(BOUNDS, mark(inks.navy, "n")),
  "mark-mono-paper.svg": svg(BOUNDS, mark(inks.paper, "p")),
  "mark-small.svg": svg("40 150 960 724", small(inks.onLight, "sl")),
  "mark-small-dark-ground.svg": svg("40 150 960 724", small(inks.onDark, "sd")),
  "wordmark.svg": svg("0 -2 660 156", word(color.navy)),
  "wordmark-dark-ground.svg": svg("0 -2 660 156", word(color.paper)),
  "lockup.svg": svg("0 -24 870 182", lockup(inks.onLight, color.navy, "ll")),
  "lockup-dark-ground.svg": svg("0 -24 870 182", lockup(inks.onDark, color.paper, "ld")),
};

// [png name, source svg, size]. The same set for each mode.
const rasterSet = (mode) => [
  ...[1024, 512, 256, 192, 128, 64, 48].map((n) => [`icon${mode}-${n}.png`, `icon${mode}.svg`, n]),
  ...[32, 24, 16].map((n) => [`icon${mode}-${n}.png`, `favicon${mode}.svg`, n]),
  [`icon${mode}-maskable-512.png`, `icon${mode}-square.svg`, 512],
  [`apple-touch-icon${mode}-180.png`, `icon${mode}-square.svg`, 180],
];
const rasters = [...rasterSet(""), ...rasterSet("-dark")];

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

/** A macOS .icns whose entries are PNG images. */
function icns(images) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.write(type, 0, "ascii");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  };
  return chunk("icns", Buffer.concat(images.map(([type, data]) => chunk(type, data))));
}

/** Copies the built icons to where the web app and the desktop shell read them. */
function installAppIcons() {
  // The desktop shell cannot switch with the system setting, so it always takes the navy version.
  const png = (n) => fs.readFileSync(path.join(here, "png", `icon-dark-${n}.png`));
  const app = (...p) => path.join(here, "..", "apps", ...p);
  const desktop = (name) => app("desktop", "src-tauri", "icons", name);
  // The web mark is the favicon and the 20 px sidebar logo, so it takes the small drawing.
  // It switches to the dark version with the system setting.
  fs.writeFileSync(
    app("web", "public", "mark.svg"),
    files["favicon.svg"].replace(
      "<title>Sunny</title>",
      `<title>Sunny OS</title>
  ${FOLLOW}`,
    ),
  );
  // The sidebar and sign-in screen show the name beside the mark, on navy.
  // At that size the line needs the small drawing.
  fs.writeFileSync(app("web", "public", "logo-mark.svg"), files["mark-small-dark-ground.svg"]);
  fs.writeFileSync(app("web", "public", "logo-word.svg"), files["wordmark-dark-ground.svg"]);
  for (const [name, size] of [
    ["32x32.png", 32],
    ["128x128.png", 128],
    ["128x128@2x.png", 256],
    ["icon.png", 512],
  ]) {
    fs.writeFileSync(desktop(name), png(size));
  }
  fs.copyFileSync(path.join(here, "png", "sunny-dark.ico"), desktop("icon.ico"));
  const entries = [
    ["icp4", 16],
    ["icp5", 32],
    ["ic11", 32],
    ["ic12", 64],
    ["ic07", 128],
    ["ic08", 256],
    ["ic13", 256],
    ["ic09", 512],
    ["ic14", 512],
    ["ic10", 1024],
  ];
  fs.writeFileSync(desktop("icon.icns"), icns(entries.map(([type, n]) => [type, png(n)])));
}

async function main() {
  const out = (...p) => path.join(here, ...p);
  for (const dir of ["svg", "png"]) {
    fs.rmSync(out(dir), { recursive: true, force: true });
    fs.mkdirSync(out(dir));
  }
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

  const sizes = [16, 24, 32, 48, 64, 128, 256];
  for (const mode of ["", "-dark"]) {
    fs.writeFileSync(
      out("png", `sunny${mode}.ico`),
      ico(sizes.map((n) => [n, fs.readFileSync(out("png", `icon${mode}-${n}.png`))])),
    );
  }
  installAppIcons();
}

main();
