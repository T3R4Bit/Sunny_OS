/** Initial web JavaScript: the entry chunk and everything it imports statically, gzipped. */
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const LIMIT = 250 * 1024;
const dist = new URL("../apps/web/dist/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL(".vite/manifest.json", dist), "utf8"));

const files = new Set();
const walk = (key) => {
  const chunk = manifest[key];
  if (files.has(chunk.file)) return;
  files.add(chunk.file);
  for (const next of chunk.imports ?? []) walk(next);
};
for (const [key, chunk] of Object.entries(manifest)) if (chunk.isEntry) walk(key);
if (!files.size) throw new Error("no entry chunk in the build manifest");

let total = 0;
for (const file of files) {
  const size = gzipSync(readFileSync(new URL(file, dist)), { level: 9 }).length;
  total += size;
  console.log(`  ${(size / 1024).toFixed(1).padStart(7)} KB  ${file}`);
}
// Route splitting is part of the budget: charts and the Observer stay out of the first load.
const leaked = [...files].filter((f) => /pixi|DeepStats|Observer/i.test(f));
console.log(`initial JS ${(total / 1024).toFixed(1)} KB gzipped (budget ${LIMIT / 1024} KB)`);
if (total > LIMIT || leaked.length) {
  console.error(leaked.length ? `must be split out: ${leaked.join(", ")}` : "over budget");
  process.exit(1);
}
