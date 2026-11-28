import { expect, test } from "@playwright/test";
import { peekRole, seedSettings } from "./helpers";

// Visual review captures. Run with SCREENSHOTS=1 npx playwright test e2e/screens.spec.ts
test.skip(!process.env.SCREENSHOTS, "screenshots only on demand");

test("capture key screens", async ({ page }) => {
  await seedSettings(
    page,
    { language: "bn", graphics: "auto", offlineRounds: 1 },
    { name: "রাজু", avatar: "kite", localNames: ["", "", "", ""] },
  );
  await page.goto("/");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: "test-results/screens/menu-bn.png" });
  await page.goto("/online");
  await expect(page.getByTestId("create-room")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("create-room").click();
  await expect(page.getByTestId("lobby")).toBeVisible();
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "test-results/screens/lobby.png" });
  await page.goto("/play/bots");
  await page.getByTestId("start-bots").click();
  const role = await peekRole(page);
  if (role === "police") {
    await page.locator('[data-testid^="seat-"][aria-pressed]').first().click();
    await page.screenshot({ path: "test-results/screens/police-select.png" });
    await page.getByTestId("accuse").click();
  }
  await expect(page.getByTestId("round-result")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/screens/result.png" });
  await page.getByTestId("next-round").click();
  await expect(page.getByTestId("final-results")).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: "test-results/screens/final.png" });
});
