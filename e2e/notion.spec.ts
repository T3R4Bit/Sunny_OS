/** The parts that make the workspace feel like Notion: blocks, pictures, looks and databases. */
import type { Page } from "@playwright/test";
import { expect, open, test } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.request.post("/api/auth/fixture-login", { data: { profile: "web" } });
});

const editor = (page: Page) => page.locator(".editor .cm-content").first();
const at = (path: string) => `/workspace/${path.split("/").map(encodeURIComponent).join("/")}`;

async function make(page: Page, title: string, text = "", parent = "notes"): Promise<string> {
  const reply = await page.request.post("/api/pages", { data: { parent, title, text } });
  expect(reply.ok()).toBe(true);
  return (await reply.json()).path;
}
const read = async (page: Page, path: string): Promise<string> =>
  (await (await page.request.get("/api/pages/item", { params: { path } })).json()).text;
const more = async (page: Page, item: string) => {
  await page.locator(".page-menu > summary").first().click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
};

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("blocks are dragged, turned into others and copied", async ({ page }) => {
  const path = await make(page, "Blocks", "Alpha\n\nBeta\n\nGamma\n");
  await open(page, at(path));
  const handle = page.getByRole("button", { name: "Move this block, or open its menu" });
  await editor(page).getByText("Gamma").hover();
  await expect(handle).toBeVisible();
  const from = (await handle.boundingBox())!;
  const top = (await editor(page).getByText("Alpha").boundingBox())!;
  await page.mouse.move(from.x + 5, from.y + 10);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y - 20, { steps: 4 });
  await page.mouse.move(top.x + 5, top.y - 2, { steps: 6 });
  await expect(page.locator(".drop-line")).toBeVisible();
  await page.mouse.up();
  await expect.poll(() => read(page, path)).toBe("Gamma\n\nAlpha\n\nBeta\n");

  await editor(page).getByText("Alpha").hover();
  await handle.click();
  await page.getByRole("menuitem", { name: "Heading 2" }).click();
  await expect.poll(() => read(page, path)).toBe("Gamma\n\n## Alpha\n\nBeta\n");
  await editor(page).getByText("Beta").hover();
  await handle.click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect.poll(() => read(page, path)).toBe("Gamma\n\n## Alpha\n\nBeta\n\nBeta\n");

  // The same from the keyboard.
  await editor(page).getByText("Gamma").click();
  await page.keyboard.press("Control+Shift+ArrowDown");
  await expect.poll(() => read(page, path)).toBe("## Alpha\n\nGamma\n\nBeta\n\nBeta\n");
  await page.keyboard.press("Control+/");
  await page.getByRole("menuitem", { name: "Callout" }).click();
  await expect.poll(() => read(page, path)).toContain("> [!note] Gamma");
  await expect(editor(page).locator(".cm-callout")).toContainText("NoteGamma");
});

test("a toggle opens and closes, and keeps how it was left", async ({ page }) => {
  const path = await make(page, "Toggles", "> [!toggle]+ Packing\n> Tent and stove\n\nAfter\n");
  await open(page, at(path));
  await expect(editor(page)).toContainText("Tent and stove");
  await editor(page).getByRole("button", { name: "Close" }).click();
  await expect(editor(page)).not.toContainText("Tent and stove");
  await expect.poll(() => read(page, path)).toContain("> [!toggle]- Packing");
  await page.reload();
  await expect(editor(page)).toContainText("After");
  await expect(editor(page)).not.toContainText("Tent and stove");
  // On a locked page it still opens to read, and the page itself stays as it was.
  await more(page, "Lock");
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  await editor(page).getByRole("button", { name: "Open" }).click();
  await expect(editor(page)).toContainText("Tent and stove");
  expect(await read(page, path)).toContain("> [!toggle]- Packing");
});

test("a table is edited in place", async ({ page }) => {
  const path = await make(
    page,
    "Grid",
    "Above\n\n| Part | Mass |\n| --- | --- |\n| Wing | **2 kg** |\n",
  );
  await open(page, at(path));
  const cells = editor(page).locator("td, th");
  await expect(cells.last()).toHaveText("2 kg");
  await cells.last().click();
  await expect(cells.last()).toHaveText("**2 kg**");
  await page.keyboard.press("Control+a");
  await page.keyboard.type("3 | 4 kg");
  await page.keyboard.press("Enter");
  // Enter on the last row adds one.
  await expect(cells).toHaveCount(6);
  await page.keyboard.type("new");
  await page.keyboard.press("Tab");
  await expect
    .poll(() => read(page, path))
    .toBe("Above\n\n| Part | Mass |\n| --- | --- |\n| Wing | 3 \\| 4 kg |\n|  | new |\n");
  await editor(page).getByRole("button", { name: "Add column" }).click();
  await expect(cells).toHaveCount(9);
});

test("pictures are kept in the vault, by choosing and by pasting", async ({ page }) => {
  const path = await make(page, "Pictures", "Look\n");
  await open(page, at(path));
  await editor(page).getByText("Look").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  // Asked for early: a chooser nobody waits for opens a real window, which blocks the browser.
  const chooser = page.waitForEvent("filechooser");
  await page.keyboard.type("/picture");
  await expect(page.getByRole("option", { name: "Picture or file" })).toBeVisible();
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
  await (await chooser).setFiles({
    name: "dot.png",
    mimeType: "image/png",
    buffer: Buffer.from(PNG, "base64"),
  });
  await expect.poll(() => read(page, path)).toMatch(/!\[\[files\/\d{4}-\d{2}\/dot\.png\]\]/);
  await expect(editor(page).locator("img")).toHaveCount(1);
  expect(
    await editor(page)
      .locator("img")
      .evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBe(1);

  const paste = (data: Record<string, string>, file = false) =>
    editor(page).evaluate(
      (node, { data, file, png }) => {
        const transfer = new DataTransfer();
        for (const [type, text] of Object.entries(data)) transfer.setData(type, text);
        if (file) {
          const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
          transfer.items.add(new File([bytes], "image.png", { type: "image/png" }));
        }
        node.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }),
        );
      },
      { data, file, png: PNG },
    );
  await paste({}, true);
  await expect.poll(() => read(page, path)).toMatch(/Picture \d{4}-\d{2}-\d{2} [\d.]+\.png\]\]/);
});

test("pasting keeps the shape of a web page and makes links of addresses", async ({ page }) => {
  const path = await make(page, "Paste", "Read this first\n");
  await open(page, at(path));
  const paste = (html: string, text: string) =>
    editor(page).evaluate(
      (node, [html, text]) => {
        const transfer = new DataTransfer();
        if (html) transfer.setData("text/html", html);
        transfer.setData("text/plain", text!);
        node.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }),
        );
      },
      [html, text],
    );
  await editor(page).getByText("Read this first").dblclick();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await paste("", "https://example.org/a");
  await expect.poll(() => read(page, path)).toBe("[Read this first](https://example.org/a)\n");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await paste(
    '<h2>Plan</h2><ul><li>One <b>bold</b></li><li>Two</li></ul><script>alert(1)</script><img src="https://example.org/x.png" alt="pic">',
    "Plan One bold Two",
  );
  await expect
    .poll(() => read(page, path))
    .toContain("## Plan\n\n- One **bold**\n- Two\n\n[pic](https://example.org/x.png)");
  expect(await read(page, path)).not.toContain("alert");
});

test("a page has an icon, a cover, favorites, a lock and an outline", async ({ page }) => {
  const path = await make(page, "Looks", "# One\n\ntext\n\n## Two\n\n## Three\n");
  await open(page, at(path));
  await expect(page.getByRole("navigation", { name: "On this page" })).toBeVisible();
  await more(page, "Icon, cover and font");
  await page.getByRole("textbox", { name: "Icon" }).fill("🚀");
  await page.getByRole("button", { name: "Use", exact: true }).click();
  await page.getByRole("button", { name: "Cover ember" }).click();
  await page.getByRole("button", { name: "Serif" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.locator(".page-icon")).toHaveText("🚀");
  await expect(page.locator('.cover[data-cover="ember"]')).toBeVisible();
  await expect.poll(() => read(page, path)).toContain('icon: "🚀"\ncover: ember\nfont: serif');
  await more(page, "Add to favorites");
  await expect(page.locator(".favorites").getByRole("link", { name: /Looks/ })).toBeVisible();

  // Selecting everything and deleting it spares what is above the text.
  await editor(page).getByText("text", { exact: true }).click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await page.keyboard.type("Fresh");
  await expect.poll(() => read(page, path)).toMatch(/favorite: "?true"?\n---\nFresh$/);
  await page.keyboard.press("Control+z");

  await more(page, "Lock");
  await expect(page.locator(".page-bar")).toContainText("Locked");
  await expect(editor(page)).toHaveAttribute("contenteditable", "false");
  await more(page, "Unlock");
  await expect(editor(page)).toHaveAttribute("contenteditable", "true");
});

test("trash and move can be undone from the notice", async ({ page }) => {
  const path = await make(page, "Undo me", "x");
  await open(page, at(path));
  await more(page, "Move to trash");
  await page.locator("dialog").getByRole("button", { name: "Move to trash" }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page).toHaveURL(/Undo%20me$/);
  await expect(editor(page)).toHaveText("x");
  await more(page, "Move to");
  await page.locator("dialog").getByRole("button", { name: "Top of the workspace" }).click();
  await expect(page).toHaveURL(/workspace\/Undo%20me$/);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page).toHaveURL(/notes\/Undo%20me$/);
});

test("a database is made, filled, grouped and filtered", async ({ page }) => {
  await open(page, "/workspace");
  await page.getByRole("button", { name: "New page", exact: true }).last().click();
  await page.locator("dialog").getByRole("textbox").first().fill("Parts");
  await page.getByRole("button", { name: "Database", exact: true }).click();
  await page.getByRole("button", { name: "Create" }).click();
  const base = page.getByRole("region", { name: "Database" });
  await expect(base.getByRole("tab", { name: "Table" })).toHaveAttribute("aria-selected", "true");

  await base.getByRole("button", { name: "Add column" }).click();
  await page.locator("dialog").getByRole("textbox").first().fill("Cost");
  await page.getByRole("combobox", { name: "Holds" }).selectOption("number");
  await page.locator("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await expect(base.getByRole("columnheader", { name: "Cost" })).toBeVisible();

  // A new row opens beside the table, with its name ready to type.
  const beside = page.locator("dialog.peek");
  for (const [name, cost] of [
    ["Wing", "120"],
    ["Wheel", "80"],
  ] as const) {
    await base.getByRole("button", { name: "New row" }).click();
    const field = beside.getByRole("textbox", { name: "Page name" });
    await expect(field).toHaveValue("Untitled");
    await field.fill(name);
    await field.press("Enter");
    await expect(beside.getByRole("textbox", { name: "Page name" })).toHaveValue(name);
    await beside.getByRole("textbox", { name: "Cost" }).fill(cost);
    await beside.getByRole("textbox", { name: "Cost" }).press("Enter");
    await expect.poll(() => read(page, `Parts/${name}`)).toContain(`Cost: ${cost}`);
    await page.keyboard.press("Escape");
    await expect(beside).toHaveCount(0);
  }
  await base.getByRole("combobox", { name: "Total of Cost" }).selectOption("sum");
  await expect(base.locator("tfoot")).toContainText("200");

  const wing = base.getByRole("row", { name: /Wing/ });
  await wing.getByRole("combobox", { name: "Status" }).selectOption("Done");
  await expect.poll(() => read(page, "Parts/Wing")).toContain("Status: Done");

  await base.getByRole("tab", { name: "Board" }).click();
  const lane = (name: string) =>
    base.locator(".lane").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await expect(lane("Done")).toContainText("Wing");
  await lane("No Status").getByRole("button", { name: "Wheel" }).dragTo(lane("In progress"));
  await expect.poll(() => read(page, "Parts/Wheel")).toContain("Status: In progress");
  await expect(lane("In progress")).toContainText("Wheel");

  await base.getByRole("tab", { name: "Table" }).click();
  await base.getByRole("button", { name: "Filter and sort" }).click();
  await page.getByRole("button", { name: "Add a filter" }).click();
  await page.getByRole("combobox", { name: "Column" }).selectOption("Cost");
  await page.getByRole("combobox", { name: "Test" }).selectOption("more than");
  await page.getByRole("textbox", { name: "Value" }).fill("100");
  await page.locator("dialog").getByRole("button", { name: "Save" }).click();
  await expect(base.getByRole("row", { name: /Wheel/ })).toHaveCount(0);
  await expect(base.getByRole("row", { name: /Wing/ })).toHaveCount(1);

  // Renaming a column renames it on every row.
  await base.getByRole("button", { name: "Cost", exact: true }).click();
  await page.locator("dialog").getByRole("textbox").first().fill("Price");
  await page.locator("dialog").getByRole("button", { name: "Save" }).click();
  await expect.poll(() => read(page, "Parts/Wheel")).toContain("Price: 80");
  await expect(base.getByRole("row", { name: /Wheel/ })).toHaveCount(0);
});

test("the sample database shows every kind of view", async ({ page }) => {
  await open(page, at("Reading"));
  const base = page.getByRole("region", { name: "Database" });
  await expect(base.getByRole("row", { name: /Race Car Aerodynamics/ })).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/database-table.png" });
  for (const [name, shows] of [
    ["Board", ".lane"],
    ["Shelf", ".gallery-card"],
    ["Finish by", ".month-day"],
  ] as const) {
    await base.getByRole("tab", { name }).click();
    await expect(base.locator(shows).first()).toBeVisible();
    if (name === "Board") await page.screenshot({ path: "docs/screenshots/database-board.png" });
  }
  const overflow = await page.evaluate(() => document.body.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a page starts from a template, and everything exports", async ({ page }) => {
  await open(page, "/workspace");
  await page.keyboard.press("n");
  await page.locator("dialog").getByRole("textbox").first().fill("This week");
  await page.getByRole("combobox", { name: "Start from" }).selectOption("templates/Weekly plan");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(editor(page)).toContainText("Three things that matter");
  const reply = await page.request.get("/api/pages/export");
  expect(reply.headers()["content-type"]).toBe("application/zip");
  expect((await reply.body()).subarray(0, 2).toString()).toBe("PK");
});

test("quick add makes a note, a to-do or an event from anywhere", async ({ page }) => {
  await open(page, "/health");
  await page.keyboard.press("c");
  const field = page.getByRole("textbox", { name: "What is it?" });
  await field.fill("Trim the hedge tomorrow 3pm to 4pm");
  await expect(page.locator("dialog").getByRole("status")).toContainText("3:00 PM to 4:00 PM");
  // Closing by accident keeps what was typed.
  await page.keyboard.press("Escape");
  await page.keyboard.press("c");
  await expect(field).toHaveValue("Trim the hedge tomorrow 3pm to 4pm");
  await expect(page.locator("dialog").getByRole("status")).toContainText("3:00 PM");
  await field.press("Enter");
  await page.getByRole("button", { name: "Event added. Open" }).click();
  await expect(page.locator(".event-line")).toContainText("3:00 PM to 4:00 PM");

  await page.keyboard.press("c");
  await field.fill("Wider wheels next season?");
  await field.press("Enter");
  await expect(page.getByRole("button", { name: "Noted in Inbox. Open" })).toBeVisible();
  await expect.poll(() => read(page, "Inbox")).toContain("Wider wheels next season?");
});
