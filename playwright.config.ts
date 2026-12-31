import { defineConfig } from "@playwright/test"

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  reporter: [["list"]],
  use: {
    baseURL: "http://localhost:4610",
    // The installed Chrome, so nothing has to be downloaded.
    channel: "chrome",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node scripts/dev.ts --built",
    url: "http://localhost:4610/readyz",
    reuseExistingServer: true,
    timeout: 60_000,
  },
})
