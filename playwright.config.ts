import { existsSync, rmSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const port = 8788;
// Point the suite at an already running core, for example the Docker container.
const external = process.env.SUNNY_OS_E2E_URL;
const data = "test-results-data";
// Core reads typed times in its timezone and the browser shows them in its own, so both are pinned.
const timezone = "America/New_York";
// Each run starts from a freshly seeded fixture database.
if (!process.env.TEST_WORKER_INDEX) rmSync(data, { recursive: true, force: true });

// Installed Edge can leave its temporary profile unremovable on Windows, and the runner then
// waits on it until the global timeout. Installed Chrome exits cleanly, so it comes first.
const chrome = `${process.env.PROGRAMFILES}\\Google\\Chrome\\Application\\chrome.exe`;
const channel = process.env.SUNNY_OS_E2E_CHANNEL ?? (existsSync(chrome) ? "chrome" : "msedge");

export default defineConfig({
  testDir: "e2e",
  // A stuck run ends by itself.
  globalTimeout: 10 * 60_000,
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    baseURL: external ?? `http://localhost:${port}`,
    viewport: { width: 1600, height: 1000 },
    timezoneId: timezone,
    // Locally an installed browser is used; CI downloads Playwright's Chromium.
    ...(process.env.CI ? {} : { channel }),
    trace: "retain-on-failure",
  },
  webServer: external
    ? undefined
    : {
        command: "uv run core",
        url: `http://localhost:${port}/api/health`,
        reuseExistingServer: false,
        env: {
          SUNNY_OS_FIXTURES: "1",
          SUNNY_OS_HOST: "127.0.0.1",
          SUNNY_OS_PORT: String(port),
          SUNNY_OS_DATA_DIR: data,
          SUNNY_OS_TIMEZONE: timezone,
          SUNNY_OS_VAULT_DIR: `${data}/vault`,
          SUNNY_OS_KEY_EXPIRY: "weather=2099-01-01",
        },
      },
});
