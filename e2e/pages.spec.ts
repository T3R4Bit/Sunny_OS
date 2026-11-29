/** Opens every page on fixtures and saves a screenshot of each. */
import { blurLayers, expect, open, test } from "./helpers";

const shot = (name: string) => `docs/screenshots/${name}.png`;

const PAGES: [string, string, string][] = [
  ["dashboard", "/", "Dashboard"],
  ["debrief-morning", "/debrief?mode=morning", "Debrief"],
  ["debrief-night", "/debrief?mode=night", "Debrief"],
  ["observer", "/observer", "Observer"],
  ["projects", "/projects/default/sunny-os", "Projects"],
  ["money", "/money", "Money"],
  ["health", "/health", "Health"],
  ["chats", "/chats/c-1?profile=default", "Chats"],
  ["settings", "/settings", "Settings"],
];

for (const [name, path, heading] of PAGES) {
  test(name, async ({ page }) => {
    await open(page, path);
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeAttached();
    // Let live widgets and the replayed events arrive.
    await page.waitForTimeout(name === "observer" ? 24_000 : 1500);
    expect(await blurLayers(page)).toBeLessThanOrEqual(4);
    const overflow = await page.evaluate(() => document.body.scrollWidth - innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: shot(name) });
  });
}

test("dashboard fills exactly one screen, then deep stats", async ({ page }) => {
  await open(page, "/");
  await expect(page.locator("[data-widget]")).toHaveCount(12);
  const bottoms = await page
    .locator("[data-widget]")
    .evaluateAll((cells) => cells.map((c) => c.getBoundingClientRect().bottom));
  expect(Math.max(...bottoms)).toBeLessThanOrEqual(1000);
  expect(Math.max(...bottoms)).toBeGreaterThan(940);
  // Nothing inside a widget is cut off sideways.
  await expect(page.locator(".widget-body").first()).toBeVisible();
  await page.locator(".deep").scrollIntoViewIfNeeded();
  await expect(page.getByText("Infrastructure, 48 hours")).toBeVisible();
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot("dashboard-deep-stats") });
  await open(page, "/");
  await page.screenshot({ path: shot("dashboard-full"), fullPage: true });
});

for (const [width, height] of [
  [1280, 720],
  [1440, 880],
  [1920, 1080],
] as const) {
  test(`no widget overflows sideways at ${width} by ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, "/");
    await expect(page.locator("[data-widget]")).toHaveCount(12);
    const wide = await page.locator("[data-widget]").evaluateAll((cells) =>
      cells
        .filter((cell) => {
          const body = cell.querySelector(".widget-body")!;
          const edge = body.getBoundingClientRect().right + 1;
          // Truncated text clips itself; anything else past the edge is cut off.
          return [
            ...body.querySelectorAll("button, .tag, .stat-value, .headline, .figure, a"),
          ].some((el) => !el.closest(".truncate") && el.getBoundingClientRect().right > edge);
        })
        .map((cell) => cell.getAttribute("data-widget")),
    );
    expect(wide).toEqual([]);
  });
}

test("clock and sleep are not cut off when the grid scrolls", async ({ page }) => {
  // Below 1100 px the grid has six columns and more rows than fit one screen.
  await page.setViewportSize({ width: 928, height: 958 });
  await open(page, "/");
  await expect(page.locator("[data-widget]")).toHaveCount(12);
  for (const id of ["clock", "sleep"]) {
    const hidden = await page
      .locator(`[data-widget="${id}"] .widget-body`)
      .evaluate((body) => body.scrollHeight - body.clientHeight);
    expect(hidden, id).toBeLessThanOrEqual(0);
  }
});

test.describe("kiosk", () => {
  test.use({ viewport: { width: 1024, height: 600 }, hasTouch: true });

  test("dashboard and observer only, without money", async ({ page }) => {
    await open(page, "/kiosk");
    await expect(page.locator("[data-widget]")).toHaveCount(9);
    await expect(page.locator('[data-widget="money"], [data-widget="warren"]')).toHaveCount(0);
    await expect(page.getByText(/\$\d/)).toHaveCount(0);
    expect(await blurLayers(page)).toBe(0);
    const response = await page.request.get("/api/money");
    expect(response.status()).toBe(403);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: shot("kiosk") });
    await page.getByRole("link", { name: "Observer" }).click();
    await page.waitForFunction(() => (window.__observer?.frames ?? 0) > 10);
    expect(await page.evaluate(() => window.__observer?.renderer)).toBe("canvas2d");
    await page.waitForTimeout(23_000);
    await page.screenshot({ path: shot("kiosk-observer") });
  });
});

test.describe("tablet and phone", () => {
  for (const [name, width, height, columns] of [
    ["tablet", 820, 1180, 6],
    ["phone", 390, 844, 2],
  ] as const) {
    test(name, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page, "/");
      const tracks = await page
        .locator(".widget-grid")
        .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
      expect(tracks).toBe(columns);
      await page.screenshot({ path: shot(`dashboard-${name}`) });
    });
  }
});

declare global {
  interface Window {
    __observer?: { frames: number; renderer: string };
  }
}
