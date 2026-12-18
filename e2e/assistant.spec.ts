/** Asking Sunny, the network diagram and map, and the Project Wizard, on fixtures. */
import { expect, open, test } from "./helpers";

test("ask: says what is not connected and quotes the docs", async ({ page }) => {
  await open(page, "/ask");
  const box = page.getByRole("textbox", { name: "Question about Sunny OS" });
  await box.fill("Can you play music on Spotify?");
  await box.press("Enter");
  await expect(page.getByText("Spotify is not connected").first()).toBeVisible();
  await expect(page.getByText("not built", { exact: true })).toBeVisible();
  await box.fill("Who won the 1966 World Cup?");
  await box.press("Enter");
  await expect(page.getByText("Sunny OS's docs do not cover that").first()).toBeVisible();
});

test("ask: the command palette hands over a question", async ({ page }) => {
  await open(page, "/");
  await page.keyboard.press("Control+k");
  const search = page.getByRole("combobox", { name: "Search pages and actions" });
  await search.fill("how do alarms work while sleeping");
  await page.getByRole("option", { name: /^Ask Sunny:/ }).click();
  await expect(page).toHaveURL(/\/ask$/);
  await expect(page.getByText("Fixture answer").first()).toBeVisible();
  await expect(page.getByText("written by a model")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/ask.png" });
});

test("weekly check: run now, and read what it found", async ({ page }) => {
  await open(page, "/settings");
  await page.getByRole("button", { name: "Run now" }).click();
  const vault = page.getByRole("region", { name: "Vault" });
  await expect(vault).toBeVisible();
  await expect(page.getByText(/Saved in the vault as Health checks/)).toBeVisible();
  await vault.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "docs/screenshots/weekly-check.png" });
});

test("network diagram: each device under what it connects to, with what core calls", async ({
  page,
}) => {
  await open(page, "/network");
  const diagram = page.getByRole("img", { name: /^Network diagram of 9 devices and the internet/ });
  await expect(diagram).toBeVisible();
  const nas = diagram.locator('[data-card="TrueNAS"]');
  await expect(nas).toContainText("Jellyfin");
  await expect(nas).toContainText("Hermes");
  await expect(nas).toContainText("Sunny OS");
  await expect(diagram.locator('[data-card="Phone"]')).toBeVisible();
  await expect(page.getByRole("region", { name: "Networks" })).toContainText("192.168.40.0/24");
  await page.screenshot({ path: "docs/screenshots/network-diagram.png" });

  const map = page.locator('[data-host="TrueNAS"]');
  await expect(map).toContainText("Hermes");
  await expect(map).toContainText("Vault");
  await map.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "docs/screenshots/network-map.png" });
});

test("network diagram: a device's connection and contents, edited from the list", async ({
  page,
}) => {
  await open(page, "/network");
  const panel = page.locator(".panel", {
    has: page.getByRole("heading", { name: "Devices and logins" }),
  });
  const row = panel.locator('[data-device="Phone"]');
  const dialog = page.getByRole("dialog");
  await row.getByRole("button", { name: "Edit" }).click();
  const choose = (name: string) => dialog.getByRole("combobox", { name, exact: true });
  await choose("Connects to").selectOption({ label: "Access point" });
  await choose("By").selectOption({ label: "Wi-Fi" });
  await choose("Network").selectOption({ label: "LAN" });
  await dialog.getByText("Runs and keeps").click();
  await dialog.getByRole("button", { name: "Add app, VM or pool" }).click();
  await dialog.getByRole("textbox", { name: "Name", exact: true }).last().fill("Home app");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(row).toContainText("Connects to Access point over Wi-Fi, on LAN");
  await expect(page.locator('[data-card="Phone"]')).toContainText("Home app");

  await panel.getByRole("button", { name: "Networks" }).click();
  await dialog.getByRole("button", { name: "Add network" }).click();
  await dialog.getByRole("textbox", { name: "Name", exact: true }).last().fill("Guest");
  await dialog.getByRole("spinbutton", { name: "VLAN" }).last().fill("30");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("region", { name: "Networks" })).toContainText("Guest");
});

test("compute queue: each server's lane, idle between calls", async ({ page }) => {
  await open(page, "/settings");
  const model = page.getByRole("region", { name: "model" });
  await expect(model).toContainText("1 at a time");
  await expect(model).toContainText("Idle.");
  await expect(page.getByRole("region", { name: "speech to text" })).toBeVisible();
  await model.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "docs/screenshots/compute-queue.png" });
});

test("network map: read again after an integration check", async ({ page }) => {
  await open(page, "/network");
  await expect(page.locator('[data-host="TrueNAS"]')).toBeVisible();
  const again = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/network");
  await page.getByRole("button", { name: "Check now" }).click();
  expect((await again).ok()).toBe(true);
});

test("devices and logins: import, change, and Sunny gets the list", async ({ page }) => {
  await open(page, "/network");
  const panel = page.locator(".panel", {
    has: page.getByRole("heading", { name: "Devices and logins" }),
  });
  await expect(panel.locator('[data-device="TrueNAS"]')).toContainText("Sunny may use");
  await panel.scrollIntoViewIfNeeded();
  await page.screenshot({ path: "docs/screenshots/devices.png" });

  await panel.getByRole("button", { name: "Import" }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("textbox")
    .fill(
      "100.64.0.31 spare-box owner@ linux active\nHost spare-agent\n  HostName 100.64.0.31\n  User agent\n  Port 44",
    );
  await dialog.getByRole("button", { name: "Import" }).click();
  const spare = panel.locator('[data-device="spare-box"]');
  await expect(spare).toContainText("agent :44");
  await expect(spare).toContainText("yours only");
  await expect(page.locator('[data-host="spare-box"]')).toBeVisible();

  await spare.getByRole("button", { name: "Edit" }).click();
  await dialog.getByRole("checkbox", { name: "Sunny may use this login" }).check();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(spare).toContainText("Sunny may use");
  await expect(panel.getByRole("status")).toContainText("Sunny has this list");

  await spare.getByRole("button", { name: "Delete" }).click();
  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(spare).toHaveCount(0);
});

test("project wizard: three questions make one folder", async ({ page }) => {
  await open(page, "/projects?new");
  const dialog = page.getByRole("dialog");
  // A new name each run, so the suite can run again against the same data.
  const name = `Greenhouse ${Date.now()}`;
  for (const [question, answer, button] of [
    ["What is the project called?", name, "Next"],
    ["Which area does it belong in?", "homelab", "Next"],
    ["What is it for?", "Log the greenhouse temperature.", "Preview"],
  ] as const) {
    // The area field offers existing areas, so it is not a plain text box.
    await dialog.getByLabel(question).fill(answer);
    await dialog.getByRole("button", { name: button }).click();
  }
  await expect(dialog.getByText("This folder will be made:")).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/project-wizard.png" });
  await dialog.getByRole("button", { name: "Create folder" }).click();
  await expect(dialog.getByRole("status")).toContainText("Created homelab/greenhouse-");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/projects$/);
});

test("sidebar mark: says what Sunny is doing", async ({ page }) => {
  await open(page, "/");
  const mark = page.getByRole("img", { name: /^Sunny: / });
  // The sample data has an approval waiting.
  await expect(mark).toHaveAttribute("data-state", "approval");
  await expect(mark).toHaveAccessibleName("Sunny: waiting for you");
});

test("compute queue widget: on the dashboard, not the kiosk", async ({ page }) => {
  await open(page, "/");
  const widget = page.locator('[data-widget="queue"]');
  await expect(widget).toContainText("Compute queue");
  await expect(widget.getByRole("link", { name: "detail" })).toBeVisible();
});

test("compute queue widget: says when it could not refresh", async ({ page, problems }) => {
  await open(page, "/");
  const widget = page.locator('[data-widget="queue"]');
  await expect(widget.getByRole("link", { name: "detail" })).toBeVisible();
  await page.route("**/api/queue", (route) => route.fulfill({ status: 500, body: "{}" }));
  // Any model call changes the queue, which makes the widget read it again.
  await page.evaluate(() =>
    fetch("/api/dump", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "Buy washers on Friday" }),
    }),
  );
  await expect(widget).toContainText("not up to date");
  await expect(widget.getByRole("link", { name: "detail" })).toBeVisible();
  // The failed read is the point of the test.
  problems.length = 0;
});

test("sign-in: settings makes only narrow keys, and signing out asks for a password", async ({
  page,
  problems,
}) => {
  await open(page, "/settings");
  const panel = page.locator("section.panel").filter({ hasText: "Sign-ins and keys" });
  await expect(panel.getByLabel("Key type").locator("option")).toHaveText([
    "iPhone shortcuts (signals only)",
    "Pi screen (kiosk only)",
    "Pi updater (updates only)",
    "Assistant: Sunny or Claude (workspace only)",
  ]);
  await expect(panel.getByText("this one")).toBeVisible();
  // Fixtures sign a new visitor in by themselves; refuse that, so the page stays signed out.
  await page.route("**/api/auth/fixture-login", (route) => route.abort());
  await page.getByRole("button", { name: "Sign out" }).first().click();
  await page.getByLabel("Username").fill("owner");
  await page.getByLabel("Password").fill("a guess at the password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText(/no password is set yet/)).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/sign-in.png" });
  // The refused sign-in is the point of the test.
  problems.length = 0;
});

test("pi screen: check for update asks, and says it is waiting", async ({ page }) => {
  await open(page, "/kiosk");
  await page.getByRole("button", { name: "Update", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Check for update" }).click();
  await expect(dialog.getByRole("status")).toContainText("Waiting for the Pi to connect.");
  await expect(dialog.getByRole("button", { name: "Check for update" })).toBeDisabled();
  await page.screenshot({ path: "docs/screenshots/kiosk-update.png" });
});

test("sunny asks back, and an uncovered question goes to a chat", async ({ page }) => {
  await open(page, "/ask");
  await page
    .getByLabel("Question about Sunny OS")
    .fill("Which zebra or giraffe paints the fence lilac? Ask me first");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await page.getByRole("button", { name: "Let Sunny work it out" }).click();
  await expect(page).toHaveURL(/\/chats\//);
  const card = page.locator("form.approval").filter({ hasText: "Sunny asks" });
  await expect(card).toContainText("Which one do you mean?");
  await page.waitForTimeout(400);
  await page.screenshot({ path: "docs/screenshots/sunny-asks.png" });
  await card.getByRole("button", { name: "The notes folder" }).click();
  await expect(card).toHaveCount(0);
  await expect(page.getByText("Using The notes folder.")).toBeVisible();
});
