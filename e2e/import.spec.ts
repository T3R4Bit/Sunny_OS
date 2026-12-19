/** The Workspace tab with everything in it, and a Notion export brought into it. */
import { crc32 } from "node:zlib";
import { expect, open, test } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.request.post("/api/auth/fixture-login", { data: { profile: "web" } });
});

/** A zip without compression, which is all a test needs. */
function zip(files: Record<string, string>): Buffer {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const [title, data] = [Buffer.from(name), Buffer.from(text)];
    const about = Buffer.alloc(26);
    about.writeUInt16LE(20, 0);
    about.writeUInt16LE(0x800, 2);
    about.writeUInt32LE(crc32(data), 10);
    about.writeUInt32LE(data.length, 14);
    about.writeUInt32LE(data.length, 18);
    about.writeUInt16LE(title.length, 22);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    about.copy(entry, 6);
    entry.writeUInt32LE(at, 42);
    index.push(entry, title);
    parts.push(Buffer.from("PK\x03\x04", "latin1"), about, title, data);
    at += 30 + title.length + data.length;
  }
  const list = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(list.length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, list, end]);
}

const id = (n: number) => n.toString(16).padStart(32, "0");
const EXPORT = zip({
  [`Private & Shared/Lab book ${id(1)}.md`]: `# Lab book\n\n[Projects](Lab%20book/Projects%20${id(2)}.csv)\n\n<aside>\n💡 Back it up.\n</aside>\n`,
  [`Private & Shared/Lab book/Projects ${id(2)}_all.csv`]:
    'Name,Status,type\nGuitar build,In progress,"Build, Music"\nOld robot,Done,Build\n',
  [`Private & Shared/Lab book/Projects/Guitar build ${id(3)}.md`]:
    "# Guitar build\n\nStatus: In progress\ntype: Build, Music\n\nLeft handed.\n",
  [`Private & Shared/Lab book/Projects/Old robot ${id(4)}.md`]:
    "# Old robot\n\nStatus: Done\ntype: Build\n",
});

test("one tab holds pages, calendar, to-dos, shopping and projects", async ({ page }) => {
  await open(page, "/workspace");
  const sidebar = page.getByRole("navigation", { name: "Pages" });
  for (const name of ["Calendar", "To-dos", "Shopping", "Projects"]) {
    await expect(sidebar.getByRole("link", { name })).toHaveCount(0);
  }
  const views = page.getByRole("navigation", { name: "Workspace" });
  const tree = page.locator(".pages-side .tree").first();
  for (const [name, path] of [
    ["Calendar", "/calendar"],
    ["To-dos", "/todos"],
    ["Shopping", "/shopping"],
    ["Projects", "/projects"],
  ] as const) {
    await views.getByRole("link", { name }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
    await expect(views.getByRole("link", { name })).toHaveAttribute("aria-current", "page");
    await expect(sidebar.getByRole("link", { name: "Workspace" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(tree).toBeVisible();
  }
  await page.screenshot({ path: "docs/screenshots/projects-all.png" });
  // The shortcut still goes there, and N adds what the view holds.
  await page.keyboard.press("g");
  await page.keyboard.press("l");
  await expect(page).toHaveURL(/\/shopping$/);
  await page.keyboard.press("n");
  await expect(page.getByRole("textbox", { name: "Items" })).toBeFocused();
  await page.keyboard.type("Solder");
  await page.keyboard.press("Enter");
  await expect(page.locator(".todo").filter({ hasText: "Solder" })).toBeVisible();
  // The front page has the same list.
  await views.getByRole("link", { name: "Home" }).click();
  await page.locator(".todo").filter({ hasText: "Solder" }).getByRole("checkbox").click();
  await expect(page.locator(".todo").filter({ hasText: "Solder" })).toHaveCount(0);
});

test("a Notion export is brought in, and taken back", async ({ page }) => {
  await open(page, "/workspace");
  await page.getByRole("button", { name: "Import" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Include private pages");
  await page.screenshot({ path: "docs/screenshots/import.png" });
  const pick = async (name: string, buffer: Buffer) =>
    dialog.getByLabel("The zip file").setInputFiles({ name, mimeType: "application/zip", buffer });
  await pick("export.zip", EXPORT);
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(dialog.getByRole("status")).toContainText("Brought in 4 pages.");
  await expect(dialog.getByRole("status")).toContainText("2 projects");
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.locator(".pages-side .tree").getByRole("link", { name: "Lab book" }).click();
  await expect(page.locator(".cm-callout")).toContainText("Back it up.");
  await open(page, "/projects");
  const mine = page.locator(".panel").filter({ hasText: "Your projects" });
  await expect(mine.getByRole("listitem").filter({ hasText: "Guitar build" })).toContainText(
    "In progress",
  );
  await expect(mine.getByText("Finished: ")).toBeVisible();
  await mine.getByRole("link", { name: "As a table or board" }).click();
  await expect(page.locator(".database")).toContainText("Music");
  await expect(
    page.locator(".database").getByRole("row").filter({ hasText: "FSAE" }),
  ).toContainText("active");

  // The same file again changes nothing, and what is new can be taken back.
  await page.getByRole("button", { name: "Import" }).click();
  await pick("export.zip", EXPORT);
  await dialog.getByRole("button", { name: "Import" }).click();
  await expect(dialog.getByRole("status")).toContainText("There was nothing new.");
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Import" }).click();
  await pick("more.zip", zip({ [`Passing ${id(9)}.md`]: "# Passing\n\nFor now.\n" }));
  await dialog.getByRole("button", { name: "Import" }).click();
  await dialog.getByRole("button", { name: "Take it back" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.locator(".pages-side .tree").getByRole("link", { name: "Passing" }),
  ).toHaveCount(0);
});

// Other specs share this core, and expect the sample projects as they were.
test.afterAll(async ({ browser }) => {
  const page = await browser.newPage();
  await page.request.post("/api/auth/fixture-login", { data: { profile: "web" } });
  for (const path of ["Lab book", "projects/Guitar build", "projects/Old robot"]) {
    await page.request.post("/api/pages/trash", { data: { path } });
  }
  const projects = await page.request.get("/api/pages/item", { params: { path: "projects" } });
  if (projects.ok()) {
    const { version } = await projects.json();
    await page.request.put("/api/pages/item", {
      data: { path: "projects", base: version, text: "" },
    });
  }
  await page.close();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the views are a row at the top, and everything fits", async ({ page }) => {
    for (const path of ["/workspace", "/calendar", "/todos", "/shopping", "/projects"]) {
      await open(page, path);
      await expect(page.getByRole("navigation", { name: "Workspace" })).toBeVisible();
      const over = await page.evaluate(() => document.body.scrollWidth - innerWidth);
      expect(over, path).toBeLessThanOrEqual(0);
    }
    await page.screenshot({ path: "docs/screenshots/projects-phone.png" });
  });
});
