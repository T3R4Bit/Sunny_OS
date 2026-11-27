/**
 * Speed budgets that can be measured in a browser. Results are written to docs/budgets.json.
 * Frame-rate floors are lenient in CI, whose runners render in software.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, open, test } from "./helpers";

const FILE = "docs/budgets.json";
const results: Record<string, number | string> = {};
const ci = !!process.env.CI;

test.afterAll(() => {
  let previous = {};
  try {
    previous = JSON.parse(readFileSync(FILE, "utf8"));
  } catch {}
  writeFileSync(FILE, `${JSON.stringify({ ...previous, ...results }, null, 2)}\n`);
});

test("dashboard paints from cache under 300 ms", async ({ page }) => {
  await open(page, "/");
  await page.waitForTimeout(1500); // let the snapshot reach IndexedDB
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      const ready = [...document.querySelectorAll(".widget-body")].filter(
        (b) => !b.querySelector(".skeleton"),
      );
      if (ready.length >= 12) {
        (window as unknown as { __painted: number }).__painted = performance.now();
        observer.disconnect();
      }
    }).observe(document, { subtree: true, childList: true });
  });
  // The API is held back, so only the cache can fill the board.
  await page.route("**/api/**", async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.continue();
  });
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    await page.reload();
    const handle = await page.waitForFunction(
      () => (window as unknown as { __painted?: number }).__painted,
      null,
      { timeout: 1900 },
    );
    times.push((await handle.jsonValue()) as number);
  }
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const median = times.sort((a, b) => a - b)[2]!;
  results.cachedFirstPaintMs = Math.round(median);
  expect(median).toBeLessThan(ci ? 600 : 300);
});

test("input to paint under 50 ms", async ({ page }) => {
  await open(page, "/");
  await page.waitForTimeout(1000);
  const times: number[] = [];
  for (let i = 0; i < 10; i++) {
    times.push(
      await page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const start = performance.now();
            document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true }));
            requestAnimationFrame(() => setTimeout(() => resolve(performance.now() - start)));
          }),
      ),
    );
    await page.waitForTimeout(100);
  }
  const worst = times.sort((a, b) => a - b)[8]!;
  results.inputToPaintP90Ms = Math.round(worst * 10) / 10;
  expect(worst).toBeLessThan(ci ? 100 : 50);
});

const fps = (page: Page, ms: number) =>
  page.evaluate(
    (duration) =>
      new Promise<number>((resolve) => {
        const first = window.__observer?.frames ?? 0;
        const start = performance.now();
        setTimeout(() => {
          const frames = (window.__observer?.frames ?? 0) - first;
          resolve((frames * 1000) / (performance.now() - start));
        }, duration);
      }),
    ms,
  );

test("scrolling the dashboard holds the frame rate", async ({ page }) => {
  await open(page, "/");
  await page.locator(".deep").scrollIntoViewIfNeeded();
  await page.waitForTimeout(1500);
  const rate = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        window.scrollTo(0, 0);
        let frames = 0;
        const start = performance.now();
        const step = () => {
          frames++;
          window.scrollBy(0, 12);
          if (performance.now() - start < 2500) requestAnimationFrame(step);
          else resolve((frames * 1000) / (performance.now() - start));
        };
        requestAnimationFrame(step);
      }),
  );
  results.scrollFps = Math.round(rate);
  expect(rate).toBeGreaterThan(ci ? 20 : 50);
});

test("observer frame rate, desktop", async ({ page }) => {
  await open(page, "/observer");
  await page.waitForFunction(() => (window.__observer?.frames ?? 0) > 20);
  const rate = await fps(page, 4000);
  results.observerDesktopFps = Math.round(rate);
  results.observerDesktopRenderer = await page.evaluate(() => window.__observer!.renderer);
  expect(rate).toBeGreaterThan(ci ? 10 : 45);
  expect(rate).toBeLessThan(75);
});

test("observer frame rate and memory, kiosk", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await open(page, "/kiosk/observer");
  await page.waitForFunction(() => (window.__observer?.frames ?? 0) > 20);
  // Four times slower than this machine: a stand-in, not a Pi.
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const rate = await fps(page, 4000);
  await session.send("Performance.enable");
  const { metrics } = await session.send("Performance.getMetrics");
  const heap = metrics.find((m) => m.name === "JSHeapUsedSize")!.value;
  results.observerKioskFpsAt4xThrottle = Math.round(rate);
  results.kioskJsHeapMb = Math.round(heap / 1e5) / 10;
  expect(rate).toBeGreaterThan(ci ? 10 : 24);
  expect(rate).toBeLessThan(34);
  expect(heap).toBeLessThan(80e6);
});

declare global {
  interface Window {
    __observer?: { frames: number; renderer: string };
  }
}
