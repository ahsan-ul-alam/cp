import { defineConfig, devices } from "@playwright/test";

/**
 * Admin Control Center E2E — separate from the game suite (playwright.config.ts).
 *
 *   npm run build -w @chor-police/web
 *   TEST_DATABASE_URL=postgresql://… npx playwright test -c playwright.admin.config.ts
 *
 * Runs the production web build on :3200 against TEST_DATABASE_URL (migrated). Accounts are
 * provisioned with the real CLI in global setup. Realtime is pointed at REALTIME_INTERNAL_URLS
 * (default: an unreachable port) so the UI's "unavailable, not zero" behaviour is exercised;
 * set ADMIN_E2E_REALTIME_URL to a running realtime server to test live monitoring.
 */
const PORT = 3200;
const DB = process.env.TEST_DATABASE_URL ?? "";
const REALTIME = process.env.ADMIN_E2E_REALTIME_URL ?? "http://127.0.0.1:4999";

export const ADMIN_E2E_SECRETS = {
  ADMIN_SESSION_SECRET: "e2e-session-secret-0123456789abcdefghij",
  ADMIN_INTERNAL_SECRET: process.env.ADMIN_INTERNAL_SECRET ?? "e2e-internal-secret-0123456789abcdefghij",
  ADMIN_ENCRYPTION_KEY: "e2e-encryption-key-0123456789abcdefghij",
};

export default defineConfig({
  testDir: "./e2e-admin",
  globalSetup: "./e2e-admin/global-setup.ts",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] }, grepInvert: /@mobile/ },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"] }, grep: /@mobile/ },
  ],
  webServer: [
    {
      command: `npm run start -w @chor-police/web -- -p ${PORT}`,
      url: `http://localhost:${PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: {
        DATABASE_URL: DB,
        REALTIME_INTERNAL_URLS: REALTIME,
        ADMIN_TIMEZONE: "Asia/Dhaka",
        ...ADMIN_E2E_SECRETS,
      },
    },
  ],
});
