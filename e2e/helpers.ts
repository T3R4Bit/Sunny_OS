import { test as base, expect, type Page } from "@playwright/test";

/** Every test fails on a console error, a page error or a CSP violation. */
export const test = base.extend<{ problems: string[] }>({
  problems: [
    async ({ page }, use) => {
      const problems: string[] = [];
      page.on("console", (message) => {
        const text = message.text();
        if (message.type() === "error" || /content security policy/i.test(text)) {
          problems.push(text);
        }
      });
      page.on("pageerror", (error) => problems.push(error.message));
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator(".skeleton")).toHaveCount(0, { timeout: 15_000 });
}

export const blurLayers = (page: Page) =>
  page.evaluate(
    () =>
      [...document.querySelectorAll("*")].filter((el) => {
        const value = getComputedStyle(el).backdropFilter;
        const box = el.getBoundingClientRect();
        return (
          value && value !== "none" && box.width > 0 && box.bottom > 0 && box.top < innerHeight
        );
      }).length,
  );
