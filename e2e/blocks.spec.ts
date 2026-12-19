/** Blocks that draw something, and cells that are worked out: the last of what Notion has. */
import type { Page } from "@playwright/test";
import { expect, open, test } from "./helpers";

test.beforeEach(async ({ page }) => {
  await page.request.post("/api/auth/fixture-login", { data: { profile: "web" } });
});

const editor = (page: Page) => page.locator(".editor .cm-content").first();
const at = (path: string) => `/workspace/${path.split("/").map(encodeURIComponent).join("/")}`;
const make = async (page: Page, title: string, text = "", parent = "notes"): Promise<string> => {
  const reply = await page.request.post("/api/pages", { data: { parent, title, text } });
  expect(reply.ok()).toBe(true);
  return (await reply.json()).path;
};
const read = async (page: Page, path: string): Promise<string> =>
  (await (await page.request.get("/api/pages/item", { params: { path } })).json()).text;
const pick = async (page: Page, typed: string, name: string) => {
  await page.keyboard.type(`/${typed}`);
  await expect(page.getByRole("option", { name: new RegExp(`^${name}`) }).first()).toBeVisible();
  await page.waitForTimeout(150);
  await page.keyboard.press("Enter");
};

test("columns are typed in where they stand", async ({ page }) => {
  const path = await make(page, "Side by side");
  await open(page, at(path));
  await editor(page).click();
  await pick(page, "2 col", "2 columns");
  const column = (n: number) => page.getByRole("textbox", { name: `Column ${n}` });
  await expect(column(1)).toBeFocused();
  await page.keyboard.type("Left **side**");
  await column(2).click();
  await page.keyboard.type("- [ ] Right");
  await expect
    .poll(() => read(page, path))
    .toBe("> [!columns]\n> Left **side**\n> ***\n> - [ ] Right\n");
  const [one, two] = [await column(1).boundingBox(), await column(2).boundingBox()];
  expect(Math.abs(one!.y - two!.y)).toBeLessThan(2);
  expect(two!.x).toBeGreaterThan(one!.x + one!.width - 2);
  await column(2).getByRole("checkbox", { name: "Right" }).click();
  await expect.poll(() => read(page, path)).toContain("- [x] Right");
  // One history for the whole page.
  await column(1).click();
  await page.keyboard.press("Control+z");
  await expect.poll(() => read(page, path)).toContain("- [ ] Right");
  await expect(column(2).getByRole("checkbox")).not.toBeChecked();
  await page.locator(".cm-columns").hover();
  await page.getByRole("button", { name: "Add column" }).click();
  await expect(column(3)).toBeVisible();
  await page.getByRole("button", { name: "Back to one" }).click();
  await expect.poll(() => read(page, path)).toMatch(/^Left \*\*side\*\*\n\n- \[ \] Right\n/);
});

test("a section of another page shows here, and follows it", async ({ page }) => {
  await make(page, "Source", "Intro\n\n## Parts\n\n- Rope\n\n## Other\n\nNo\n");
  const path = await make(page, "Shows it", "Before\n\n![[Source#Parts]]\n\n![[Shows it]]\n");
  await open(page, at(path));
  const shown = page.getByRole("region", { name: "Source, Parts" }).first();
  await expect(shown).toContainText("Rope");
  await expect(shown).not.toContainText("No");
  // A page that shows itself ends somewhere.
  await expect(page.getByText("Open it to read on.").first()).toBeVisible();
  const source = await (
    await page.request.get("/api/pages/item", { params: { path: "notes/Source" } })
  ).json();
  await page.request.put("/api/pages/item", {
    data: { path: source.path, base: source.version, text: source.text.replace("Rope", "Anchor") },
  });
  await expect(shown).toContainText("Anchor");
  await shown.getByRole("button", { name: "Source, Parts" }).click();
  await expect(page).toHaveURL(/notes\/Source$/);
});

test("equations, comments, buttons and players", async ({ page }) => {
  const path = await make(
    page,
    "Drawn",
    [
      "Start",
      "",
      "Lift is $L = \\frac{1}{2} \\rho v^2 S C_L$, for $5 or $10.%%check this%%",
      "",
      "$$",
      "\\int_0^1 x^2 \\, dx = \\frac{1}{3}",
      "$$",
      "",
      "$$\\frac{1$$",
      "",
      "![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)",
      "",
      "```",
      "![[Source]]",
      "![](https://www.youtube.com/watch?v=abc)",
      "![[photo.png]]",
      "```",
      "",
      "```button",
      "label: Add a to-do",
      "add: - [ ] Next",
      "```",
      "",
      "```button",
      "label: New note",
      "page: notes",
      "title: From a button",
      "```",
      "",
    ].join("\n"),
  );
  await open(page, at(path));
  await expect(page.locator(".cm-math math")).toHaveCount(2);
  await expect(page.locator(".cm-math mfrac").first()).toBeVisible();
  await expect(editor(page)).toContainText("for $5 or $10.");
  await expect(page.locator(".cm-math-wrong")).toHaveText("\\frac{1");
  await expect(page.locator(".cm-comment")).toHaveText("check this");

  // In a block of code they are only text.
  await expect(editor(page)).toContainText("![[Source]]");
  await expect(editor(page)).toContainText("![[photo.png]]");
  await expect(page.locator(".cm-embed, .cm-picture")).toHaveCount(0);
  await expect(page.locator(".cm-site")).toHaveCount(1);

  // The other site is not asked for anything until the button is pressed.
  const asked: string[] = [];
  await page.route(/youtube/, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: "<p>player</p>" });
  });
  await expect(page.locator(".cm-site iframe")).toHaveCount(0);
  await page.screenshot({ path: "docs/screenshots/workspace-blocks.png" });
  await page.getByRole("button", { name: "Show from YouTube" }).click();
  await expect(page.frameLocator(".cm-site iframe").getByText("player")).toBeVisible();
  expect(asked).toEqual(["https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"]);

  await page.getByRole("button", { name: "Add a to-do" }).click();
  await expect.poll(() => read(page, path)).toContain("add: - [ ] Next\n```\n- [ ] Next\n");
  await page.getByRole("button", { name: "New note" }).click();
  await expect(page).toHaveURL(/notes\/From%20a%20button$/);
});

test("a formula, a rollup and a timeline", async ({ page }) => {
  await make(page, "Boat parts", "", "");
  await make(page, "Sail", "---\nCost: 40\n---\n", "Boat parts");
  await make(page, "Rope", "---\nCost: 2.5\n---\n", "Boat parts");
  const path = await make(page, "Boat plans", "", "");
  const day = (from: number) => {
    const d = new Date(Date.now() + from * 86_400_000);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  await page.request.put("/api/pages/database", {
    data: {
      path,
      info: {
        columns: [
          { name: "Needs", kind: "page" },
          { name: "Start", kind: "date" },
          { name: "End", kind: "date" },
        ],
        views: [{ name: "Table", kind: "table" }],
      },
    },
  });
  for (const [title, props] of [
    ["One", { Needs: ["Boat parts/Sail", "Boat parts/Rope"], Start: day(1), End: day(6) }],
    ["Two", { Needs: "Boat parts/Rope", Start: day(4) }],
    ["Three", {}],
  ] as const) {
    await page.request.post("/api/pages/database/row", { data: { path, title, props, text: "" } });
  }
  await open(page, at(path));
  const dialog = page.getByRole("dialog");
  const add = async (name: string, kind: string) => {
    await page.getByRole("button", { name: "Add column" }).click();
    await dialog.getByRole("textbox", { name: "Name" }).fill(name);
    await dialog.getByRole("combobox", { name: "Holds" }).selectOption(kind);
  };
  await add("Price", "rollup");
  await dialog.getByRole("combobox", { name: "Their property" }).fill("Cost");
  await dialog.getByRole("combobox", { name: "Show" }).selectOption("sum");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  const row = (name: string) => page.getByRole("row").filter({ hasText: name });
  await expect(row("One").getByRole("cell", { name: "42.5", exact: true })).toBeVisible();

  await add("With tax", "formula");
  const formula = dialog.getByRole("textbox", { name: "Formula" });
  await formula.fill('prop("Prise") * 2');
  await expect(dialog.getByRole("status")).toHaveText("There is no column called Prise.");
  await formula.fill('round(prop("Price") * 1.1, 2)');
  await expect(dialog.getByRole("status")).toContainText("46.75");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(row("One").getByRole("cell", { name: "46.75", exact: true })).toBeVisible();
  await expect(row("Two").getByRole("cell", { name: "2.75", exact: true })).toBeVisible();

  // A page the rollup reads lives elsewhere, and is changed there.
  const cost = (value: string) =>
    page.request.patch("/api/pages/item", {
      data: { path: "Boat parts/Rope", props: { Cost: value } },
    });
  await cost("5");
  await expect(row("Two").getByRole("cell", { name: "5.5", exact: true })).toBeVisible();
  await cost("2.5");
  await expect(row("Two").getByRole("cell", { name: "2.75", exact: true })).toBeVisible();

  // A column's new name reaches the formulas that use it.
  await page.getByRole("button", { name: "Price", exact: true }).click();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Parts price");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("columnheader", { name: "Parts price" })).toBeVisible();
  await expect(row("One").getByRole("cell", { name: "46.75", exact: true })).toBeVisible();

  await page.getByRole("button", { name: "New view" }).click();
  await dialog.getByRole("combobox", { name: "Shown as" }).selectOption("timeline");
  await expect(dialog.getByRole("combobox", { name: "Ends on" })).toHaveValue("End");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  const bar = page.locator(".timeline-bar").filter({ hasText: "One" });
  await expect(bar).toBeVisible();
  await page.screenshot({ path: "docs/screenshots/workspace-timeline.png" });
  // Two days to the right: 12 pixels a day.
  const box = (await bar.getByRole("button").boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + 32, box.y + 10, { steps: 3 });
  await page.mouse.move(box.x + 44, box.y + 10, { steps: 3 });
  await page.mouse.up();
  await expect
    .poll(() => read(page, "Boat plans/One"))
    .toContain(`Start: ${day(3)}\nEnd: ${day(8)}`);
  const grip = (await bar.locator(".timeline-grip[data-end]").boundingBox())!;
  await page.mouse.move(grip.x + 4, grip.y + 10);
  await page.mouse.down();
  // In one go, as with a quick hand.
  await page.mouse.move(grip.x + 40, grip.y + 10);
  await page.mouse.up();
  await expect
    .poll(() => read(page, "Boat plans/One"))
    .toContain(`Start: ${day(3)}\nEnd: ${day(11)}`);
  await bar.getByRole("button").press("ArrowLeft");
  await expect
    .poll(() => read(page, "Boat plans/One"))
    .toContain(`Start: ${day(2)}\nEnd: ${day(10)}`);
  await expect(page.getByRole("button", { name: "Three" })).toBeVisible();
  // The worked-out cells also stand on the row's own page.
  await bar.getByRole("button").press("Enter");
  await expect(
    page.getByRole("dialog").locator(".property").filter({ hasText: "With tax" }),
  ).toContainText("46.75");
});

/** The new name takes a while to reach core, as over a phone connection. Until then nothing says
 * that the page has moved, so what a test does next comes first on any machine. */
const slowMoves = async (page: Page, ms: number) => {
  const done = { count: 0 };
  await page.route("**/api/pages/move", async (route) => {
    await new Promise((wait) => setTimeout(wait, ms));
    const reply = await route.fetch();
    await route.fulfill({ response: reply });
    done.count++;
  });
  return done;
};

test("a value typed while the row is still being named is kept", async ({ page }) => {
  const path = await make(page, "Slow names", "", "");
  await page.request.put("/api/pages/database", {
    data: { path, info: { columns: [{ name: "Cost", kind: "number" }], views: [] } },
  });
  await open(page, at(path));
  const moves = await slowMoves(page, 1500);
  await page.getByRole("button", { name: "New row" }).click();
  const beside = page.locator("dialog.peek");
  const name = beside.getByRole("textbox", { name: "Page name" });
  const cost = beside.getByRole("textbox", { name: "Cost" });
  await expect(name).toHaveValue("Untitled");
  await name.fill("Wheel");
  await name.press("Enter");
  await cost.fill("80");
  expect(moves.count).toBe(0);
  // Nothing is pressed: the page beside starts over under its new name while this is typed.
  await expect.poll(() => moves.count).toBe(1);
  await expect.poll(() => read(page, "Slow names/Wheel")).toContain("Cost: 80");
  await expect(cost).toHaveValue("80");
  // Typed after that, it is saved when the field is left, as anywhere.
  await cost.fill("90");
  await cost.blur();
  await expect.poll(() => read(page, "Slow names/Wheel")).toContain("Cost: 90");
});

test("a page that was left does not come back when its new name arrives", async ({ page }) => {
  const path = await make(page, "Left early", "", "");
  await page.request.put("/api/pages/database", {
    data: { path, info: { columns: [{ name: "Cost", kind: "number" }], views: [] } },
  });
  const plain = await make(page, "Old name", "Words\n");
  await open(page, at(path));
  const moves = await slowMoves(page, 800);
  await page.getByRole("button", { name: "New row" }).click();
  const beside = page.locator("dialog.peek");
  await beside.getByRole("textbox", { name: "Page name" }).fill("Closed");
  await beside.getByRole("textbox", { name: "Page name" }).press("Enter");
  await page.keyboard.press("Escape");
  await expect(beside).toHaveCount(0);
  await expect.poll(() => moves.count).toBe(1);
  await page.waitForTimeout(200);
  await expect(beside).toHaveCount(0);

  await open(page, at(plain));
  await page.getByRole("textbox", { name: "Page name" }).fill("Newer name");
  await page.getByRole("textbox", { name: "Page name" }).press("Enter");
  await page
    .getByRole("navigation", { name: "Workspace" })
    .getByRole("link", { name: "To-dos" })
    .click();
  await expect.poll(() => moves.count).toBe(2);
  await page.waitForTimeout(200);
  await expect(page).toHaveURL(/\/todos$/);
});

test("a cell just changed is not put back by an older reading", async ({ page }) => {
  const path = await make(page, "Slow reads", "", "");
  await page.request.put("/api/pages/database", {
    data: { path, info: { columns: [{ name: "Cost", kind: "number" }], views: [] } },
  });
  for (const title of ["One", "Two"]) {
    const props = { Cost: "1" };
    await page.request.post("/api/pages/database/row", { data: { path, title, props, text: "" } });
  }
  await open(page, at(path));
  const cost = page
    .getByRole("row")
    .filter({ hasText: "One" })
    .getByRole("textbox", { name: "Cost" });
  await expect(cost).toHaveValue("1");
  // Each reading says how things were when it was asked for. The first arrives when it is let go,
  // and later ones take long enough to see what the first one did.
  let read = 0;
  let letGo = () => {};
  const held = new Promise<void>((done) => {
    letGo = done;
  });
  await page.route("**/api/pages/database?*", async (route) => {
    const reply = await route.fetch();
    await (read++ ? new Promise((done) => setTimeout(done, 1000)) : held);
    await route.fulfill({ response: reply });
  });
  const older = page.waitForResponse("**/api/pages/database?*");
  await page.request.patch("/api/pages/item", {
    data: { path: "Slow reads/Two", props: { Cost: "2" } },
  });
  await expect.poll(() => read).toBe(1);
  await cost.fill("7");
  await cost.press("Enter");
  letGo();
  await older;
  await page.waitForTimeout(300);
  expect(await cost.inputValue()).toBe("7");
  // What the other device changed still arrives.
  const other = page.getByRole("row").filter({ hasText: "Two" });
  await expect(other.getByRole("textbox", { name: "Cost" })).toHaveValue("2");
  await expect(cost).toHaveValue("7");
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("columns go under each other, and nothing is cut off", async ({ page }) => {
    const path = await make(page, "Narrow", "Text\n\n> [!columns]\n> One\n> ***\n> Two\n");
    await open(page, at(path));
    const [one, two] = await Promise.all(
      [1, 2].map((n) => page.getByRole("textbox", { name: `Column ${n}` }).boundingBox()),
    );
    expect(two!.y).toBeGreaterThan(one!.y + one!.height - 1);
    expect(await page.evaluate(() => document.body.scrollWidth - innerWidth)).toBeLessThanOrEqual(
      0,
    );
  });
});
