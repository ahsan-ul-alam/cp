import { defineConfig, devices } from "@playwright/test";

/**
 * E2E runs against a production build of the web app and a realtime server started from
 * source with faster game timers. Ports are separate from `npm run dev` (3000/4000) so the
 * suite can run while a developer server is up.
 *
 * The web build must point at the E2E realtime server:
 *   NEXT_PUBLIC_REALTIME_URL=http://localhost:4100 npm run build -w @chor-police/web
 * (`npm run test:e2e` does this for you.)
 */
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const RT_PORT = Number(process.env.E2E_RT_PORT ?? 4100);
const EXTRA = (process.env.E2E_BROWSERS ?? "").split(",").map((s) => s.trim());

export default defineConfig({
  testDir: "./e2e",
  timeout: 180_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://localhost:${WEB_PORT}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "mobile-chromium", use: { ...devices["Pixel 7"] } },
    // Opt-in cross-engine runs, e.g. E2E_BROWSERS=firefox,webkit
    // (needs `npx playwright install firefox webkit` and `sudo npx playwright install-deps`).
    ...(EXTRA.includes("webkit")
      ? [{ name: "mobile-webkit", use: { ...devices["iPhone 13"] } }]
      : []),
    ...(EXTRA.includes("firefox")
      ? [{ name: "desktop-firefox", use: { ...devices["Desktop Firefox"] } }]
      : []),
  ],
  webServer: [
    {
      command: "npx tsx apps/realtime-server/src/index.ts",
      url: `http://127.0.0.1:${RT_PORT}/healthz`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        PORT: String(RT_PORT),
        HOST: "0.0.0.0",
        CORS_ORIGINS: `http://localhost:${WEB_PORT},http://127.0.0.1:${WEB_PORT}`,
        GAME_TIME_SCALE: "0.5",
        LOG_LEVEL: "warn",
        DATABASE_URL: process.env.TEST_DATABASE_URL ?? "",
      },
    },
    {
      command: `npm run start -w @chor-police/web -- -p ${WEB_PORT}`,
      url: `http://localhost:${WEB_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
      env: { DATABASE_URL: process.env.TEST_DATABASE_URL ?? "" },
    },
  ],
});
