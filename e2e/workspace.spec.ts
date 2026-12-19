/** Pages and the calendar, used the way a person does: typing, another device, no connection. */
import type { Page } from "@playwright/test";
import { blurLayers, expect, open, test } from "./helpers";

// Pages are also made and changed through the API, the way another device would.
test.beforeEach(async ({ page }) => {
  await page.request.post("/api/auth/fixture-login", { data: { profile: "web" } });
});

const editor = (page: Page) => page.locator(".editor .cm-content");
const saved = (page: Page) => expect(page.locator(".page-bar")).toContainText("Saved");

async function make(page: Page, title: string, text = "", parent = "notes"): Promise<string> {
  const reply = await page.request.post("/api/pages", { data: { parent, title, text } });
  expect(reply.ok()).toBe(true);
  return (await reply.json()).path;
}

async function read(page: Page, path: string): Promise<{ text: string; version: string }> {
  return (await page.request.get("/api/pages/item", { params: { path } })).json();
}

const at = (path: string) => `/workspace/${path.split("/").map(encodeURIComponent).join("/")}`;

test("the front page shows projects, events and recent pages", async ({ page }) => {
  await open(page, "/workspace");
  await expect(page.getByRole("heading", { level: 1, name: "Workspace" })).toBeVisible();
  await expect(
    page
      .locator(".pages-main")
      .getByRole("link", { name: /FSAE aero/ })
      .first(),
  ).toBeVisible();
  await expect(page.getByText("Project review")).toBeVisible();
  expect(await blurLayers(page)).toBeLessThanOrEqual(4);
  await page.screenshot({ path: "docs/screenshots/workspace.png" });
});

test("a page is written, saved and found again", async ({ page }) => {
  await open(page, "/workspace");
  await page.keyboard.press("n");
  await page.getByRole("textbox", { name: "Name" }).fill("Trip plan");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(page).toHaveURL(/\/workspace\/Trip%20plan$/);
  await editor(page).click();
  await page.keyboard.type("Pack the **tent** and the stove.");
  await page.keyboard.press("Enter");
  // The slash menu turns the line into a to-do.
  await page.keyboard.type("/to-do");
  await expect(page.getByRole("option", { name: /To-do/ })).toBeVisible();
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await page.keyboard.type("Buy gas");
  await saved(page);
  expect((await read(page, "Trip plan")).text).toBe(
    "Pack the **tent** and the stove.\n- [ ] Buy gas",
  );
  // Away from the cursor the marks are hidden and the bold shows as bold.
  await expect(editor(page).locator(".cm-line").first()).toHaveText("Pack the tent and the stove.");
  await editor(page).getByRole("checkbox", { name: "Buy gas" }).click();
  await expect.poll(async () => (await read(page, "Trip plan")).text).toContain("- [x] Buy gas");
  await page.getByRole("searchbox", { name: "Search pages" }).fill("stove");
  await page
    .getByRole("link", { name: /Trip plan/ })
    .first()
    .click();
  await expect(page).toHaveURL(/Trip%20plan$/);
});

test("typing does not set off shortcuts", async ({ page }) => {
  const path = await make(page, "Shortcuts");
  await open(page, at(path));
  await editor(page).click();
  await page.keyboard.type("g d and n and ? and /");
  await expect(page).toHaveURL(/Shortcuts$/);
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await saved(page);
  expect((await read(page, path)).text).toBe("**g d and n and ? and /**");
  await expect(page.locator(".sidebar")).toBeVisible();
});

test("links open pages, and offer to make a missing one", async ({ page }) => {
  const path = await make(
    page,
    "Linker",
    "First line.\n\nSee [[Reading list]] and [[Not there yet]].",
  );
  await open(page, at(path));
  await editor(page).getByText("Reading list").click();
  await expect(page).toHaveURL(/notes\/Reading%20list$/);
  await expect(page.getByRole("link", { name: "Linker" }).last()).toBeVisible();
  await page.goBack();
  await editor(page).getByText("Not there yet").click();
  await expect(page.locator("dialog").getByRole("textbox")).toHaveValue("Not there yet");
  await page.getByRole("button", { name: "Cancel" }).click();
  // The menu after [[ writes the link.
  await editor(page).getByText("First line.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" [[Pi im");
  await expect(page.getByRole("option", { name: /Pi image/ })).toBeVisible();
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await expect
    .poll(async () => (await read(page, path)).text)
    .toContain("First line. [[Pi image]]");
});

test("a change from another device appears, and both are kept", async ({ page }) => {
  const path = await make(page, "Shared", "top\n\nmiddle\n\nbottom\n");
  await open(page, at(path));
  const before = await read(page, path);
  await page.request.put("/api/pages/item", {
    data: { path, base: before.version, text: "top\n\nmiddle\n\nbottom from the phone\n" },
  });
  await expect(editor(page)).toContainText("bottom from the phone");
  // Typing here while the other device saves again.
  await editor(page).getByText("top", { exact: true }).click();
  await page.keyboard.press("End");
  const again = await read(page, path);
  await page.keyboard.type(" of the desk");
  await page.request.put("/api/pages/item", {
    data: { path, base: again.version, text: again.text.replace("middle", "middle by Sunny") },
  });
  await expect
    .poll(async () => (await read(page, path)).text)
    .toBe("top of the desk\n\nmiddle by Sunny\n\nbottom from the phone\n");
  await expect(editor(page)).toContainText("middle by Sunny");
});

test("an assistant's writing appears live, with its name", async ({ page }) => {
  const path = await make(page, "Watched", "## Plan\n\n## Parts\n");
  const made = await page.request.post("/api/devices", {
    data: { name: "Sunny", preset: "assistant" },
  });
  const { token } = await made.json();
  const write = (text: string, heading: string, where = path) =>
    page.request.post("/mcp", {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json, text/event-stream",
      },
      data: {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "append_to_page", arguments: { path: where, text, heading } },
      },
    });
  await open(page, at(path));
  const words = "The keel is laid first, then the ribs, and the planks go on last of all. ";
  await write(words.repeat(6).trim(), "Plan");
  await expect(editor(page).locator(".cm-writer")).toHaveText("Sunny");
  await page.waitForTimeout(350);
  await page.screenshot({ path: "docs/screenshots/workspace-live.png" });
  // Typing goes on undisturbed while it writes.
  await editor(page).getByText("Parts").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" list");
  await expect(editor(page).locator(".cm-writer")).toHaveCount(0, { timeout: 8000 });
  await expect(editor(page)).toContainText("last of all.");
  await expect.poll(async () => (await read(page, path)).text).toContain("## Parts list");
  expect((await read(page, path)).text).toContain(words.repeat(6).trim());

  // Somewhere else, a notice leads there.
  await write("One more.", "", "notes/Pi image");
  await page.getByRole("button", { name: /Sunny is writing in Pi image/ }).click();
  await expect(page).toHaveURL(/Pi%20image$/);
});

test("text typed without a connection survives closing the page", async ({ page, problems }) => {
  const path = await make(page, "Offline", "start\n");
  await open(page, at(path));
  await editor(page).getByText("start").click();
  await page.keyboard.press("End");
  // Only saving fails, as when core restarts.
  await page.route("**/api/pages/item", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  await page.keyboard.type(" and more");
  await expect(page.locator(".page-bar")).toContainText("Offline. Kept on this device");
  const now = await read(page, path);
  expect(now.text).toBe("start\n");
  await page.request.put("/api/pages/item", {
    data: { path, base: now.version, text: "start\n\nadded elsewhere\n" },
  });
  await page.goto("/");
  await page.unroute("**/api/pages/item");
  await open(page, at(path));
  await expect(editor(page)).toContainText("start and more");
  await expect
    .poll(async () => (await read(page, path)).text)
    .toBe("start and more\n\nadded elsewhere\n");
  await expect(editor(page)).toContainText("added elsewhere");
  await page.waitForTimeout(1500);
  expect((await read(page, path)).text).toBe("start and more\n\nadded elsewhere\n");
  const { pages } = await (await page.request.get("/api/pages")).json();
  expect(pages.filter((p: { title: string }) => p.title.startsWith("Offline"))).toHaveLength(1);
  // The refused requests are what this test is about.
  for (const text of problems.splice(0)) expect(text).toContain("ERR_FAILED");
});

test("rename, move, versions, trash and restore", async ({ page }) => {
  const path = await make(page, "Old name", "one\n");
  await make(page, "Points here", "[[Old name]]");
  await open(page, at(path));
  const name = page.getByRole("textbox", { name: "Page name" });
  await name.fill("New name");
  await name.press("Enter");
  await expect(page).toHaveURL(/notes\/New%20name$/);
  expect((await read(page, "notes/Points here")).text).toBe("[[New name]]");

  const more = async (item: string) => {
    await page.locator(".page-menu > summary").click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  };
  await more("Move to");
  await page.getByRole("textbox", { name: "Find a place" }).fill("homelab");
  await page.getByRole("button", { name: "projects/Homelab move", exact: true }).click();
  await expect(page).toHaveURL(/projects\/Homelab%20move\/New%20name$/);

  const moved = "projects/Homelab move/New name";
  await page.request.patch("/api/pages/item", { data: { path: moved, props: { mood: "good" } } });
  await expect(page.getByRole("textbox", { name: "mood" })).toHaveValue("good");

  await more("Move to trash");
  await page.locator("dialog").getByRole("button", { name: "Move to trash" }).click();
  await expect(page).toHaveURL(/projects\/Homelab%20move$/);
  await page.getByRole("button", { name: "Trash", exact: true }).click();
  await page.locator("dialog").getByRole("button", { name: "Restore" }).first().click();
  await expect(page).toHaveURL(/New%20name$/);
});

test("a project keeps its to-dos, its status and what Sunny remembers", async ({ page }) => {
  await open(page, at("projects/FSAE aero"));
  await expect(page.getByRole("combobox", { name: "status" })).toHaveValue("active");
  await page.waitForTimeout(400);
  await page.screenshot({ path: "docs/screenshots/workspace-page.png" });
  await page.getByRole("textbox", { name: "New to-do for this project" }).fill("Order carbon");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("checkbox", { name: "Order carbon" })).toBeVisible();
  await page.getByRole("combobox", { name: "status" }).selectOption("done");
  await expect
    .poll(async () => (await read(page, "projects/FSAE aero")).text)
    .toContain("status: done");
  await page.getByRole("combobox", { name: "status" }).selectOption("active");
  await page.getByRole("link", { name: "What Sunny remembers" }).click();
  await expect(editor(page)).toContainText("who cuts the rear wing moulds?");
});

test("pages are dragged into another and back", async ({ page }) => {
  await make(page, "Drag me");
  await open(page, "/workspace");
  const row = (name: string) =>
    page.locator(".tree-row").filter({ has: page.getByRole("link", { name, exact: true }) });
  await row("Drag me").dragTo(row("Reading list"));
  await expect
    .poll(async () => {
      const { pages } = await (await page.request.get("/api/pages")).json();
      return pages.find((p: { title: string }) => p.title === "Drag me").path;
    })
    .toBe("notes/Reading list/Drag me");
});

test("events are added, changed and put in the trash", async ({ page }) => {
  await open(page, "/calendar");
  await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toBeVisible();
  await page.waitForTimeout(400);
  const edges = (selector: string) =>
    page.locator(selector).evaluateAll((all) => all.map((el) => el.getBoundingClientRect().left));
  expect(await edges(".week-day")).toEqual(await edges(".week-column"));
  await page.screenshot({ path: "docs/screenshots/calendar.png" });
  await page.getByRole("button", { name: "New event" }).click();
  await page.getByRole("textbox", { name: "Name" }).fill("Haircut");
  await page.getByRole("textbox", { name: "Where" }).fill("Corner shop");
  await page.getByLabel("At", { exact: true }).fill("10:30");
  await expect(page.getByLabel("End time")).toHaveValue("11:30");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const event = page.locator(".week-event").filter({ hasText: "Haircut" });
  await expect(event).toContainText("10:30 AM");
  await event.click();
  await page.getByRole("combobox", { name: "Repeats" }).selectOption("daily");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("button", { name: "Later" }).click();
  await expect(event).toHaveCount(7);
  await event.nth(2).click();
  await page.getByRole("button", { name: "Skip this day" }).click();
  await expect(event).toHaveCount(6);
  await event.first().click();
  await page.getByRole("button", { name: "Move to trash" }).click();
  await expect(event).toHaveCount(0);

  await page.getByRole("button", { name: "Month", exact: true }).click();
  await expect(page.locator(".month-day").first()).toBeVisible();
  const overflow = await page.evaluate(() => document.body.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "Week", exact: true }).click();
});

test("the address for a phone's own calendar", async ({ page }) => {
  await open(page, "/calendar");
  await page.getByRole("button", { name: "On your phone" }).click();
  await page.getByRole("button", { name: "Make the address" }).click();
  const address = await page.getByLabel("Address").inputValue();
  const reply = await page.request.get(address);
  expect(await reply.text()).toContain("SUMMARY:Dentist");
  await page.getByRole("button", { name: "Turn off" }).click();
  await expect(page.getByRole("button", { name: "Make the address" })).toBeVisible();
  expect((await page.request.get(address)).status()).toBe(404);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the tree, a page and the calendar fit", async ({ page }) => {
    const fits = async () =>
      expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBeLessThanOrEqual(
        0,
      );
    await open(page, "/workspace");
    await fits();
    await page.locator(".tree").getByRole("link", { name: "FSAE aero", exact: true }).click();
    await expect(page.locator(".pages-side")).toBeHidden();
    await expect(editor(page)).toContainText("Front and rear wings");
    await fits();
    await page.screenshot({ path: "docs/screenshots/workspace-phone.png" });
    await open(page, "/calendar");
    await fits();
    await expect(page.locator(".agenda")).toBeVisible();
  });
});
