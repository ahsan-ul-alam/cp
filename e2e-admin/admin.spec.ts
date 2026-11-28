import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS_FILE } from "./global-setup";

const { password, accounts, guestId, tag } = JSON.parse(readFileSync(ACCOUNTS_FILE, "utf8")) as { password: string; accounts: Record<"super" | "moderator" | "analyst", string>; guestId: string; tag: string };

async function signIn(page: Page, email: string) {
  await page.goto("/admin/login");
  await page.getByTestId("login-email").fill(email);
  await page.getByTestId("login-password").fill(password);
  await page.getByTestId("login-submit").click();
  await expect(page.getByRole("heading", { name: "Overview" })).toBeVisible();
}

test("unauthenticated visitors are sent to the login page; there is no sign-up", async ({ page }) => {
  await page.goto("/admin/players");
  await expect(page).toHaveURL(/\/admin\/login\?next=%2Fadmin%2Fplayers/);
  await expect(page.getByText("There is no self-registration")).toBeVisible();
  const api = await page.request.get("/api/admin/overview");
  expect(api.status()).toBe(401);
});

test("rejects a wrong password with a generic message", async ({ page }) => {
  await page.goto("/admin/login");
  await page.getByTestId("login-email").fill(accounts.analyst);
  await page.getByTestId("login-password").fill("Wrong-password-123");
  await page.getByTestId("login-submit").click();
  await expect(page.getByTestId("login-error")).toHaveText("Incorrect e-mail or password.");
});

test("analyst sees real dashboards but no privileged areas", async ({ page }) => {
  await signIn(page, accounts.analyst);
  await expect(page.getByTestId("admin-role")).toHaveText("Read-only Analyst");
  // Real metrics, defined; registration is reported as not implemented rather than 0.
  await expect(page.getByTestId("kpi-total-guests").locator("[data-value]")).toHaveText(/^\d[\d,]*$/);
  await expect(page.getByText("Registration not implemented")).toBeVisible();
  // Realtime is unreachable in this run: live counters must read unknown, not zero.
  await expect(page.getByTestId("kpi-online-players").locator("[data-value]")).toHaveText("—");
  await expect(page.getByText(/No realtime instance is reachable/)).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Admin" });
  await expect(nav.getByRole("link", { name: "Analytics" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Audit log" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Admin accounts" })).toHaveCount(0);

  // The server refuses even if the UI is bypassed.
  await page.goto("/admin/audit");
  await expect(page.getByText("Your role does not allow this.")).toBeVisible();
  expect((await page.request.get("/api/admin/audit")).status()).toBe(403);

  // Read access to players works, without moderation controls.
  await page.goto(`/admin/players/${guestId}`);
  await expect(page.getByRole("heading", { name: `E2E Tiger ${tag}` })).toBeVisible();
  await expect(page.getByTestId("action-suspend")).toHaveCount(0);
});

test("analytics filters change the server-side range", async ({ page }) => {
  await signIn(page, accounts.analyst);
  // Report a bot match through the public telemetry endpoint (same origin as the app).
  const now = Date.now();
  const key = `k_e2e_${tag}_000000`;
  const res = await page.request.post("/api/analytics/events", {
    headers: { origin: new URL(page.url()).origin },
    data: {
      browserId: `b_e2e_${tag}_000000`,
      events: [
        { id: `e_e2e_${tag}_s00000`, type: "match_started", mode: "bots", matchKey: key, occurredAt: now - 120_000, totalRounds: 2, humanPlayers: 1, botPlayers: 3, botDifficulty: "medium" },
        { id: `e_e2e_${tag}_c00000`, type: "match_completed", mode: "bots", matchKey: key, occurredAt: now, totalRounds: 2, roundsPlayed: 2, durationMs: 120_000, humanPlayers: 1, botPlayers: 3, botDifficulty: "medium" },
      ],
    },
  });
  expect(res.ok()).toBe(true);

  await page.goto("/admin/analytics");
  const filters = page.getByTestId("analytics-filters");
  await filters.getByRole("radio", { name: "Today" }).click();
  await expect(page.getByTestId("kpi-started-range").locator("[data-value]")).not.toHaveText("0");
  await expect(page.getByText("Bot seats (not people)")).toBeVisible();
  await filters.getByRole("radio", { name: "Custom" }).click();
  await page.getByLabel("Start date").fill("2001-01-01");
  await page.getByLabel("End date").fill("2001-01-03");
  await filters.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByTestId("analytics-range")).toHaveText("1 Jan – 3 Jan");
  await expect(page.getByTestId("kpi-started-range").locator("[data-value]")).toHaveText("0");
});

test("moderator suspends and restores a guest; the audit log records both", async ({ page, browser }) => {
  await signIn(page, accounts.moderator);
  await page.goto("/admin/players");
  await page.getByTestId("player-search").fill(`E2E Tiger ${tag}`);
  await page.getByRole("link", { name: new RegExp(`E2E Tiger ${tag}`) }).click();
  await expect(page.getByTestId("action-disable")).toHaveCount(0); // needs Admin

  await page.getByTestId("action-suspend").click();
  const confirm = page.getByTestId("confirm-action");
  await expect(confirm).toBeDisabled();
  await page.getByTestId("confirm-reason").fill("E2E: offensive nickname");
  await page.getByTestId("confirm-word").fill("SUSPEND");
  await confirm.click();
  await expect(page.getByText(/Suspend applied/)).toBeVisible();
  await expect(page.getByText(/^Suspended/).first()).toBeVisible();

  await page.getByTestId("action-restore").click();
  await page.getByTestId("confirm-reason").fill("E2E: appeal accepted");
  await page.getByTestId("confirm-word").fill("RESTORE");
  await page.getByTestId("confirm-action").click();
  await expect(page.getByText(/Restore applied/)).toBeVisible();

  // A Super Admin can read the audit trail.
  const ctx = await browser.newContext();
  const su = await ctx.newPage();
  await signIn(su, accounts.super);
  await su.goto("/admin/audit");
  const table = su.getByTestId("audit-table");
  await expect(table.getByText("player.suspend").first()).toBeVisible();
  await expect(table.getByText("player.restore").first()).toBeVisible();
  await expect(table.getByText(accounts.moderator).first()).toBeVisible();
  await ctx.close();
});

test("system health reports live probe results", async ({ page }) => {
  await signIn(page, accounts.super);
  await page.goto("/admin/system");
  await expect(page.getByTestId("service-postgresql")).toContainText("Healthy");
  await expect(page.getByTestId("service-realtime-socket-io-")).toContainText("Down");
});

test("sign-out ends the session server-side", async ({ page }) => {
  await signIn(page, accounts.analyst);
  await page.getByTestId("logout").click();
  await expect(page).toHaveURL(/\/admin\/login/);
  expect((await page.request.get("/api/admin/auth/me")).status()).toBe(401);
});

test("works on a phone-sized screen @mobile", async ({ page }) => {
  await signIn(page, accounts.analyst);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("dialog", { name: "Navigation" }).getByRole("link", { name: "Players" }).click();
  await expect(page.getByRole("heading", { name: "Players" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
