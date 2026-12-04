/**
 * Drives the built desktop app against a running fixture core, through WebView2's debug port.
 * Windows only. It signs in, checks that data arrives through the Rust connection, then signs out
 * (which removes the stored credential).
 *
 *   SUNNY_OS_SMOKE_PASSWORD=<password> node scripts/desktop-smoke.mjs <core url> <username>
 */
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const [url, username] = process.argv.slice(2);
const password = process.env.SUNNY_OS_SMOKE_PASSWORD;
if (!url || !username || !password) {
  throw new Error("usage: SUNNY_OS_SMOKE_PASSWORD=… desktop-smoke.mjs <core url> <username>");
}
const exe = fileURLToPath(
  new URL("../apps/desktop/src-tauri/target/release/sunny-os-desktop.exe", import.meta.url),
);
const port = 9333;
const app = spawn(exe, [], {
  env: {
    ...process.env,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
  },
  stdio: "ignore",
});

async function attach() {
  for (let i = 0; i < 100; i++) {
    try {
      return await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  throw new Error("the app's debug port never opened");
}

let browser;
try {
  browser = await attach();
  const page =
    browser.contexts()[0].pages()[0] ?? (await browser.contexts()[0].waitForEvent("page"));
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));

  // The window starts blank; attaching early would race its first navigation.
  await page.waitForURL(/tauri\.localhost/);
  await page.waitForLoadState("load");
  const timing = await page.evaluate(() => ({
    origin: performance.timeOrigin,
    paint: performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? null,
  }));
  const started = Number(
    execFileSync("powershell", [
      "-NoProfile",
      "-Command",
      `[DateTimeOffset]::new((Get-Process -Id ${app.pid}).StartTime).ToUnixTimeMilliseconds()`,
    ]),
  );
  console.log(
    `process start to navigation ${Math.round(timing.origin - started)} ms, ` +
      `navigation to first paint ${timing.paint == null ? "n/a" : Math.round(timing.paint)} ms`,
  );

  await page.getByLabel("Core address").fill(url);
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator("[data-widget]")).toHaveCount(12, { timeout: 20_000 });
  await expect(page.locator(".skeleton")).toHaveCount(0, { timeout: 20_000 });
  await expect(page.getByText("connected", { exact: true })).toBeVisible();
  console.log("signed in: 12 widgets, socket connected");
  await page.screenshot({ path: "docs/screenshots/desktop.png", scale: "css" });

  const secret = await page.evaluate((p) => {
    const kept = JSON.stringify([localStorage, sessionStorage, document.cookie]);
    return kept.includes(p) || kept.includes("sos_");
  }, password);
  if (secret) throw new Error("the password or token is readable in the webview");

  await page.getByRole("link", { name: "Chats" }).click();
  await page.getByRole("link", { name: /Compare M-700/ }).click();
  await page.getByRole("textbox", { name: "Message" }).fill("desktop check");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(page.getByText("No model was called.")).toBeVisible({ timeout: 15_000 });
  console.log("chat streamed through the Rust connection");

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Core address")).toBeVisible();
  console.log("signed out");
  if (problems.length) throw new Error(`console problems:\n${problems.join("\n")}`);
  console.log("desktop smoke passed");
} finally {
  await browser?.close().catch(() => {});
  app.kill();
}
