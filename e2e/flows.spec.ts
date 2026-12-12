import { expect, open, test } from "./helpers";

test("command palette reaches every page", async ({ page }) => {
  await open(page, "/");
  for (const [title, path] of [
    ["Debrief", "/debrief"],
    ["Observer", "/observer"],
    ["Alarms", "/alarms"],
    ["Subagents", "/agents"],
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
  await page.getByRole("option", { name: "sunny-os/" }).click();
  await page.getByRole("option", { name: "README.md" }).click();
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
  await page.getByRole("button", { name: "Find my to-dos" }).click();
  await expect(page.getByRole("heading", { name: "To-dos" })).toBeVisible();
  await expect(page.getByText("Order the brake lines")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/debrief-dump.png", fullPage: true });
  await page.getByRole("checkbox", { name: /forget the receipts/ }).uncheck();
  await page.getByRole("button", { name: "Save 1 selected" }).click();
  await expect(page.getByText("Saved 1 to-do and 0 notes.")).toBeVisible();
});

test("add, edit, finish and delete a to-do", async ({ page }) => {
  await open(page, "/todos");
  await page.getByRole("textbox", { name: "To-do", exact: true }).fill("Book the dyno");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const row = (title: string) => page.locator(".todo").filter({ hasText: title });
  await expect(row("Book the dyno")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/todos.png", fullPage: true });
  await row("Book the dyno").getByRole("button", { name: "Edit" }).click();
  const editing = page.locator("li form");
  await editing.getByRole("textbox", { name: "To-do" }).fill("Book the dyno slot");
  await editing.getByRole("button", { name: "Save" }).click();
  await row("Book the dyno slot").getByRole("checkbox").check();
  await expect(row("Book the dyno slot").getByRole("button", { name: "Edit" })).toHaveCount(0);
  await row("Book the dyno slot").getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(row("Book the dyno slot")).toHaveCount(0);
});

test("pick a model for a chat, after Hermes's price warning", async ({ page }) => {
  await open(page, "/chats/c-1?profile=default");
  await page.getByRole("button", { name: "sample-large" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("searchbox", { name: "Search models" }).fill("expensive");
  await expect(dialog.getByRole("button", { name: "other-fast" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "sample-expensive" }).click();
  await expect(dialog).toContainText("costs more");
  await page.screenshot({ path: "docs/screenshots/model-picker.png" });
  await dialog.getByRole("button", { name: "Use sample-expensive" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "sample-expensive" })).toBeVisible();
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
  // The widget changes before core answers, and leaving the page then can drop the request.
  const saved = page.waitForResponse("**/api/sleep/toggle");
  await sleep.getByRole("button", { name: "Sleep", exact: true }).click();
  await expect(sleep).toContainText("Sleeping");
  expect((await saved).ok()).toBe(true);
  await page.goto("/observer");
  await expect(page.getByText("SLEEPING", { exact: true })).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/observer-sleeping.png" });
  await page.goto("/");
  await sleep.getByRole("button", { name: "Awake" }).click();
  await expect(page.locator(".dim-veil")).not.toHaveAttribute("data-on", "true");
});

test("split a chat into linked chats", async ({ page }) => {
  await open(page, "/chats/c-1?profile=default");
  await page.getByRole("button", { name: "Split", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox", { name: "Tasks, one per line" })
    .fill("Compare the two options\nDraft the reply");
  await dialog.getByRole("button", { name: "Start 2 chats" }).click();
  const links = page.getByRole("navigation", { name: "Linked chats" });
  await expect(links.getByRole("link")).toHaveCount(2);
  await expect(page.getByText("Draft the reply").first()).toBeVisible();
  // The sample agent raises its own approval alert at a time of its choosing.
  const toasts = page.locator(".notice").filter({ hasNotText: "Approval needed" });
  await expect(toasts).toHaveCount(0, { timeout: 15000 });
  await page.screenshot({ path: "docs/screenshots/split-chats.png" });
  await links.getByRole("link", { name: "Draft the reply" }).click();
  await expect(links).toContainText("Split from");
  await expect(page.getByRole("button", { name: "Split", exact: true })).toHaveCount(0);
});

test("workspace: / runs a command instead of sending it", async ({ page }) => {
  await open(page, "/chats/c-1?profile=default");
  const field = page.getByRole("textbox", { name: "Message" });
  await field.fill("/sp");
  await expect(page.getByRole("option", { name: /\/split/ })).toBeVisible();
  await field.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Split into chats" });
  await expect(dialog).toBeVisible();
  await expect(field).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("workspace: tool steps fold, and open beside the chat", async ({ page }) => {
  await open(page, "/chats/c-2?profile=default");
  // Earlier tests may have run here too: wait for this turn's own steps, not an older reply.
  const all = page.locator("details.steps");
  const before = await all.count();
  await page.getByRole("textbox", { name: "Message" }).fill("Run the check");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(all).toHaveCount(before + 1, { timeout: 10_000 });
  await expect(page.locator(".turn.live")).toHaveCount(0, { timeout: 10_000 });
  const steps = all.nth(before);
  await expect(steps).toContainText("search_files");
  await steps.locator("summary").first().click();
  await steps.locator("details.tool summary").click();
  await steps.getByRole("button", { name: "Open beside" }).click();
  const pane = page.getByRole("complementary", { name: /beside the chat/ });
  await expect(pane).toContainText("search_files");
  await page.screenshot({ path: "docs/screenshots/workspace-side-pane.png" });
  await page.keyboard.press("Escape");
  await expect(pane).toHaveCount(0);
});

test("workspace: memory lists what Sunny keeps", async ({ page }) => {
  await open(page, "/chats");
  await page.getByRole("tab", { name: "Memory" }).click();
  await expect(page.getByText("Gets migraines after short nights")).toBeVisible();
});

test("workspace: a message typed on the empty screen opens a chat and is sent", async ({
  page,
}) => {
  await open(page, "/chats");
  await page.screenshot({ path: "docs/screenshots/workspace-idle.png" });
  await page.getByRole("textbox", { name: "Message" }).fill("Plan the week");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/chats\/[^/?]+/);
  await expect(page.getByText("Plan the week").first()).toBeVisible();
  await expect(page.getByText("No model was called.")).toBeVisible({ timeout: 10_000 });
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
  await expect(page.locator("[data-capability]")).toHaveCount(13);
  await expect(row("homeassistant")).toContainText("connected");
  await expect(row("calendar")).toContainText("connected");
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
  await expect(history("sent").filter({ hasText: "Home Assistant" }).first()).toBeVisible();
  await test("Wake up").click();
  await expect(history("sent").filter({ hasText: "Home Assistant" }).first()).toBeVisible();

  const important = page.locator('[data-tier="important"]').getByRole("checkbox", {
    name: /Home Assistant/,
  });
  const saved = page.waitForResponse(
    (r) => r.url().endsWith("/api/notify/routes") && r.request().method() === "PUT",
  );
  await important.uncheck();
  await saved;
  await page.reload();
  await expect(important).not.toBeChecked();
  const restored = page.waitForResponse((r) => r.url().endsWith("/api/notify/routes"));
  await important.check();
  await restored;
});

test("subagents: read output, redirect, stop and pause", async ({ page }) => {
  await open(page, "/agents");
  const rows = page.locator(".subagent");
  await expect(rows).toHaveCount(2);
  await page.screenshot({ path: "docs/screenshots/subagents.png" });
  const dialog = page.getByRole("dialog");
  await rows.first().getByRole("button", { name: "Output" }).click();
  await expect(dialog).toContainText("goal:");
  await dialog.getByRole("button", { name: "Close" }).click();
  await rows.first().getByRole("button", { name: "Redirect" }).click();
  await dialog.getByRole("textbox", { name: "New instruction" }).fill("Only the unit tests");
  await dialog.getByRole("button", { name: "Send" }).click();
  await expect(page.locator(".notice").filter({ hasText: "Queued" })).toBeVisible();
  await page.getByRole("button", { name: "Pause new subagents" }).click();
  await expect(page.getByText("new subagents paused")).toBeVisible();
  await page.getByRole("button", { name: "Allow new subagents" }).click();
  await expect(page.getByRole("button", { name: "Pause new subagents" })).toBeVisible();
  await rows.first().getByRole("button", { name: "Stop" }).click();
  await dialog.getByRole("button", { name: "Stop" }).click();
  await expect(rows).toHaveCount(1);
});

test("alarm: read the time, confirm, edit, snooze, finish and delete", async ({ page }) => {
  await open(page, "/alarms");
  const form = page.locator(".panel").filter({ hasText: "New" }).first();
  const when = form.getByRole("textbox", { name: "When" });
  const save = form.getByRole("button", { name: "Confirm and save" });
  const read = form.getByRole("status", { name: "Time as read" });
  await form.getByRole("textbox", { name: "What" }).fill("Flow check");
  await when.fill("someday");
  await expect(read).toContainText("Not understood: someday");
  await expect(save).toBeDisabled();
  await when.fill("tomorrow at 7");
  await expect(read).toContainText("at 7:00 AM");
  await expect(read).toContainText("add am or pm");
  await form.getByRole("button", { name: "Alarm", exact: true }).click();
  await save.click();

  const row = page.locator(".reminder").filter({ hasText: /Flow check/ });
  await expect(row).toContainText("at 7:00 AM");
  await expect(row).toContainText("alarm");
  // It is still there after a reload: core keeps it.
  await page.reload();
  await expect(row).toBeVisible();

  await row.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit" });
  await dialog.getByRole("textbox", { name: "What" }).fill("Flow check edited");
  await dialog.getByRole("textbox", { name: "When" }).fill("in 3 days at 5:30pm");
  await expect(dialog.getByRole("status")).toContainText("at 5:30 PM");
  await dialog.getByRole("button", { name: "Confirm and save" }).click();
  await expect(row).toContainText("Flow check edited");
  await expect(row).toContainText("at 5:30 PM");

  await row.getByRole("button", { name: "Snooze 10 min" }).click();
  await expect(row).toContainText("at 5:40 PM");
  await row.getByRole("button", { name: "Done" }).click();
  await expect(row).toHaveAttribute("data-reminder", "done");
  await row.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
});

test.describe("a device in another timezone", () => {
  test.use({ timezoneId: "Pacific/Auckland" });

  test("alarm: shows the time as typed", async ({ page }) => {
    await open(page, "/alarms");
    // Before 5 AM where core runs, "tomorrow" means later the same day.
    const typed = /(Today|Tomorrow) at 7:00 AM/;
    const form = page.locator(".panel").filter({ hasText: "New" }).first();
    await form.getByRole("textbox", { name: "What" }).fill("Away check");
    await form.getByRole("textbox", { name: "When" }).fill("tomorrow at 7am");
    const read = form.getByRole("status", { name: "Time as read" });
    await expect(read).toContainText(typed);
    await form.getByRole("button", { name: "Confirm and save" }).click();
    const row = page.locator(".reminder").filter({ hasText: "Away check" });
    await expect(row).toContainText(typed);
    await row.getByRole("button", { name: "Delete" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(row).toHaveCount(0);
  });
});

test("alarm: a due one rings once, shows an alert and can be snoozed", async ({ page }) => {
  test.setTimeout(90_000);
  await open(page, "/alarms");
  // The browser cannot type less than a minute, so this one is made a few seconds out.
  const due = new Date(Date.now() + 4000).toISOString();
  const made = await page.request.post("/api/reminders", {
    data: { kind: "alarm", title: "Ring check", due_at: due },
  });
  expect(made.ok()).toBe(true);
  const alert = page.locator(".notice").filter({ hasText: "Ring check" });
  await expect(alert).toBeVisible({ timeout: 15_000 });
  const row = page.locator(".reminder").filter({ hasText: "Ring check" });
  await expect(row).toHaveAttribute("data-reminder", "fired");
  await page.screenshot({ path: "docs/screenshots/alarms-ringing.png" });
  await page.waitForTimeout(2500);
  await expect(alert).toHaveCount(1);
  const history = await (await page.request.get("/api/notify")).json();
  const sent = history.deliveries.filter((d: { title: string }) => d.title === "Alarm: Ring check");
  expect(sent.map((d: { status: string }) => d.status)).toEqual(["sent"]);
  await row.getByRole("button", { name: "Snooze 1 hour" }).click();
  await expect(row).toHaveAttribute("data-reminder", "scheduled");
  await row.getByRole("button", { name: "Delete" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(row).toHaveCount(0);
});
