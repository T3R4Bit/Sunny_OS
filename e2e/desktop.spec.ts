import type { Page } from "@playwright/test";
import { expect, test } from "./helpers";

/**
 * Stands in for the desktop shell: requests go straight to core, the update check answers with
 * `available`, and every command is recorded in `window.desktopCalls`.
 */
async function asDesktop(page: Page, available: string | null) {
  await page.addInitScript((offered) => {
    const calls: string[] = [];
    let next = 1;
    Object.assign(window, {
      desktopCalls: calls,
      __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener() {} },
      __TAURI_INTERNALS__: {
        transformCallback: () => next++,
        unregisterCallback() {},
        async invoke(command: string, args: { method: string; path: string; body: string | null }) {
          calls.push(command);
          if (command === "credentials_status") return { configured: true, url: location.origin };
          if (command === "update_check") return { current: "0.1.7", available: offered };
          if (command === "plugin:event|listen") return next++;
          if (command === "core_request") {
            const reply = await fetch(args.path, {
              method: args.method,
              body: args.body ?? undefined,
              headers: args.body ? { "content-type": "application/json" } : {},
            });
            return { status: reply.status, body: await reply.text() };
          }
          return null;
        },
      },
    });
  }, available);
}

/** The live socket never opens here, so widgets stay loading; the page around them is enough. */
async function start(page: Page) {
  await page.goto("/");
  await expect(page.getByRole("navigation", { name: "Pages" })).toBeVisible({ timeout: 15_000 });
}

const calls = (page: Page) =>
  page.evaluate(() => (window as unknown as { desktopCalls: string[] }).desktopCalls);

test("the desktop app offers a newer version once when it starts", async ({ page }) => {
  await asDesktop(page, "0.1.9");
  await start(page);
  const offer = page.getByRole("dialog", { name: "Sunny OS 0.1.9 is available" });
  await expect(offer).toBeVisible();
  await expect(offer).toContainText("This app is version 0.1.7.");
  // A stray Enter at start does not restart the app.
  await expect(page.getByRole("button", { name: "Not now" })).toBeFocused();
  await page.getByRole("button", { name: "Not now" }).click();
  await expect(offer).toBeHidden();
  expect(await calls(page)).not.toContain("update_install");

  // A reload is the same run of the app, so it does not ask again.
  await page.reload();
  await expect(page.getByRole("navigation", { name: "Pages" })).toBeVisible({ timeout: 15_000 });
  await page.waitForLoadState("networkidle");
  expect(await calls(page)).toContain("core_request");
  expect(await calls(page)).not.toContain("update_check");
  await expect(offer).toBeHidden();
});

test("Update now runs the installer", async ({ page }) => {
  await asDesktop(page, "0.1.9");
  await start(page);
  await page.getByRole("button", { name: "Update now" }).click();
  await expect.poll(() => calls(page)).toContain("update_install");
});

test("the desktop app says nothing at start when it is current", async ({ page }) => {
  await asDesktop(page, null);
  await start(page);
  await expect.poll(() => calls(page)).toContain("update_check");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
