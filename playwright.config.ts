import { rmSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const port = 8788;
// Point the suite at an already running core, for example the Docker container.
const external = process.env.PARHELION_E2E_URL;
const data = "test-results-data";
// Each run starts from a freshly seeded fixture database.
if (!process.env.TEST_WORKER_INDEX) rmSync(data, { recursive: true, force: true });

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    baseURL: external ?? `http://localhost:${port}`,
    viewport: { width: 1600, height: 1000 },
    // Locally the installed Edge is used; CI downloads Playwright's Chromium.
    ...(process.env.CI ? {} : { channel: "msedge" }),
    trace: "retain-on-failure",
  },
  webServer: external
    ? undefined
    : {
        command: "uv run core",
        url: `http://localhost:${port}/api/health`,
        reuseExistingServer: false,
        env: {
          PARHELION_FIXTURES: "1",
          PARHELION_HOST: "127.0.0.1",
          PARHELION_PORT: String(port),
          PARHELION_DATA_DIR: data,
          PARHELION_VAULT_DIR: `${data}/vault`,
        },
      },
});
