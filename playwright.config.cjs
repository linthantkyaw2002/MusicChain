const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./tests/e2e",
  timeout: 120000,
  expect: { timeout: 12000 },
  workers: 1,
  reporter: "list",
  use: {
    actionTimeout: 15000,
    trace: "retain-on-failure",
    baseURL: "http://127.0.0.1:3197",
    browserName: process.env.MUSICCHAIN_E2E_BROWSER || "chromium",
    channel: process.env.MUSICCHAIN_E2E_CHANNEL || undefined,
  },
  webServer: {
    command: "node tests/e2e/server.cjs",
    url: "http://127.0.0.1:3197/login",
    timeout: 90000,
    reuseExistingServer: false,
  },
});
