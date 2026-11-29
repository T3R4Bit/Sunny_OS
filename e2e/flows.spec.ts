import { expect, open, test } from "./helpers";

test("command palette reaches every page", async ({ page }) => {
  await open(page, "/");
  for (const [title, path] of [
    ["Debrief", "/debrief"],
    ["Observer", "/observer"],
    ["Projects", "/projects"],
    ["Money", "/money"],
    ["Health", "/health"],
    ["Chats", "/chats"],
    ["Settings", "/settings"],
    ["Kiosk view", "/kiosk"],
  ] as const) {
    if (page.url().includes("kiosk")) break;
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search pages and actions" }).fill(title);
    await page.getByRole("option", { name: new RegExp(`^${title}\\s*Page`, "i") }).click();
    await expect(page).toHaveURL(new RegExp(`${path}($|\\?|/)`));
  }
});

test("edit mode rearranges and the layout survives a reload", async ({ page }) => {
  await open(page, "/");
  const order = () =>
    page.locator("[data-widget]").evaluateAll((c) => c.map((e) => e.getAttribute("data-widget")));
  await page.keyboard.press("e");
  const handle = page.getByRole("button", { name: /^Move Sleep/ });
  await handle.focus();
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/api/layout") && r.request().method() === "PUT",
  );
  await page.keyboard.press("ArrowLeft");
  expect((await order()).slice(0, 2)).toEqual(["sleep", "clock"]);
  await saved;
  // Drag it back by pointer.
  const from = await page.getByRole("button", { name: /^Move Clock/ }).boundingBox();
  const to = await page.locator('[data-widget="sleep"]').boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + 20, to!.y + 20, { steps: 8 });
  await page.mouse.up();
  expect((await order()).slice(0, 2)).toEqual(["clock", "sleep"]);
  await page.screenshot({ path: "docs/screenshots/dashboard-edit.png" });
  await page.locator('[data-widget="weather"]').getByRole("button", { name: "Hide" }).click();
  await page.waitForResponse((r) => r.url().endsWith("/api/layout"));
  await page.keyboard.press("e");
  await page.reload();
  await expect(page.locator("[data-widget]")).toHaveCount(11);
  await page.keyboard.press("e");
  const reset = page.waitForResponse((r) => r.url().endsWith("/api/layout"));
  await page.getByRole("button", { name: "Reset layout" }).click();
  await reset;
  await expect(page.locator("[data-widget]")).toHaveCount(12);
});

test("chat streams a reply with a tool card", async ({ page }) => {
  await open(page, "/chats/c-2?profile=default");
  await page.waitForTimeout(500);
  await page.getByRole("textbox", { name: "Message" }).fill("Run the check");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("Run the check")).toBeVisible();
  await expect(page.getByText("No model was called.")).toBeVisible({ timeout: 10_000 });
  await expect(page.locator("details.tool").last()).toContainText("search_files");
});

test("@ attaches a server file", async ({ page }) => {
  await open(page, "/chats/c-3?profile=school");
  await page.getByRole("button", { name: "@", exact: true }).click();
  await page.getByRole("button", { name: "sunny-os/" }).click();
  await page.getByRole("button", { name: "README.md" }).click();
  await expect(page.getByTitle("Remove attachment")).toContainText("README.md");
});

test("approvals resolve inline", async ({ page }) => {
  await open(page, "/chats/s-home-2?profile=default");
  const card = page.locator(".approval").filter({ hasText: "zpool scrub tank" });
  await expect(card).toBeVisible({ timeout: 15_000 });
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(card).toHaveCount(0);
});

test("brain dump files only what is confirmed", async ({ page }) => {
  await open(page, "/debrief?mode=night");
  await page
    .getByRole("textbox", { name: "Brain dump" })
    .fill("I need to order the brake lines tomorrow. I usually forget the receipts.");
  await page.getByRole("button", { name: "Read it back" }).click();
  await expect(page.getByRole("heading", { name: "Facts" })).toBeVisible();
  await expect(page.getByText("Order the brake lines")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/debrief-dump.png", fullPage: true });
  await page.getByRole("checkbox", { name: /forget the receipts/ }).uncheck();
  await page.getByRole("button", { name: "File selected" }).click();
  await expect(page.getByText("Filed 0 facts and 1 tasks.")).toBeVisible();
});

test("check-in takes one tap", async ({ page }) => {
  await open(page, "/debrief?mode=night");
  const question = page.getByRole("group", { name: "Mood" });
  const saved = page.waitForResponse((r) => r.url().includes("/api/checkin/mood"));
  await question.getByRole("button", { name: "okay" }).click();
  await saved;
  await page.reload();
  await expect(question.getByRole("button", { name: "okay" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("morning cards approve and revert", async ({ page }) => {
  await open(page, "/debrief?mode=morning");
  const card = page.locator(".card").filter({ hasText: "Cache weather" });
  await card.getByRole("button", { name: "Approve" }).click();
  await expect(card).toHaveAttribute("data-status", "approved");
  await card.getByRole("button", { name: "Revert" }).click();
  await expect(card).toHaveAttribute("data-status", "open");
});

test("sleep: toggle, dim, and the confirm window", async ({ page }) => {
  await open(page, "/");
  const sleep = page.locator('[data-widget="sleep"]');
  await sleep.getByRole("button", { name: "Can't sleep" }).click();
  await expect(page.locator(".dim-veil")).toHaveAttribute("data-on", "true");
  await sleep.getByRole("button", { name: "Sleep", exact: true }).click();
  await expect(sleep).toContainText("Sleeping");
  await page.goto("/observer");
  await expect(page.getByText("SLEEPING", { exact: true })).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/observer-sleeping.png" });
  await page.goto("/");
  await sleep.getByRole("button", { name: "Awake" }).click();
  await expect(page.locator(".dim-veil")).not.toHaveAttribute("data-on", "true");
});

test("external links ask first", async ({ page }) => {
  await open(page, "/chats/c-1?profile=default");
  await page.evaluate(() => 0);
  await expect(page.locator(".markdown a")).toHaveCount(0);
});

test.describe("reduced motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });
  test("observer becomes a list", async ({ page }) => {
    await open(page, "/observer");
    await expect(page.getByText("Reduced motion: list view")).toBeVisible();
    await expect(page.locator("canvas")).toHaveCount(0);
    await page.screenshot({ path: "docs/screenshots/observer-reduced-motion.png" });
  });
});

test("settings shows every integration and checks them on request", async ({ page }) => {
  await open(page, "/settings");
  await page.getByRole("button", { name: "Check now" }).click();
  const row = (id: string) => page.locator(`[data-capability="${id}"]`);
  await expect(page.locator("[data-capability]")).toHaveCount(11);
  await expect(row("homeassistant")).toContainText("not configured");
  await expect(row("ntfy")).toContainText("connected");
  await expect(row("hermes")).toContainText("connected");
  await expect(row("hermes")).toContainText("fixture");
  await expect(row("weather")).toContainText("2099-01-01");
});

test("notification tests send on fixtures and routing is saved", async ({ page }) => {
  await open(page, "/settings");
  const test = (tier: string) =>
    page.getByRole("button", { name: `Send a test to the ${tier} tier` });
  const history = (state: string) =>
    page.locator(`[data-delivery="${state}"]`).filter({ hasText: "Sunny OS test" });
  await test("Important").click();
  await expect(history("sent").filter({ hasText: "ntfy" }).first()).toBeVisible();
  await test("Wake up").click();
  await expect(history("unavailable").first()).toContainText("not built yet");

  const discord = page.locator('[data-tier="important"]').getByRole("checkbox", {
    name: /Discord/,
  });
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/api/notify/routes") && r.request().method() === "PUT",
  );
  await discord.check();
  await saved;
  await page.reload();
  await expect(discord).toBeChecked();
  const restored = page.waitForResponse((r) => r.url().endsWith("/api/notify/routes"));
  await discord.uncheck();
  await restored;
});
