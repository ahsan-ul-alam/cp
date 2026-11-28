import { expect, test } from "@playwright/test";
import { peekRole, seedSettings, type Role } from "./helpers";

test.describe("Play with Bots", () => {
  test("plays a complete 2-round bot match on the 3D desk and starts another", async ({ page }) => {
    await seedSettings(page, { graphics: "auto", skipAnimations: false, animationSpeed: "fast" });
    await page.goto("/play/bots");
    await page.getByLabel("Nickname").fill("Tester");
    await page.getByTestId("start-bots").click();

    const screen = page.getByTestId("game-screen");
    await expect(screen).toBeVisible();
    // The 3D desk renders when WebGL is available (headless Chromium uses SwiftShader);
    // otherwise the 2D fallback takes over automatically.
    await expect(page.getByTestId("table-3d").or(page.getByTestId("table-2d"))).toBeVisible();

    for (let round = 1; round <= 2; round++) {
      await expect(page.getByTestId("round-indicator")).toContainText(`Round ${round}`);
      const role = await peekRole(page);
      expect(["babu", "police", "dakat", "chor"]).toContain(role);
      if (role === "police") {
        const suspect = page.locator('[data-testid^="seat-"][aria-pressed]').first();
        await suspect.click();
        await page.getByTestId("accuse").click();
      }
      const result = page.getByTestId("round-result");
      await expect(result).toBeVisible({ timeout: 30_000 });
      await expect(result).toHaveAttribute("data-outcome", /correct|incorrect/);
      await page.getByTestId("next-round").click();
    }

    const final = page.getByTestId("final-results");
    await expect(final).toBeVisible();
    await expect(final.getByRole("listitem")).toHaveCount(4);
    await page.getByTestId("play-again").click();
    await expect(page.getByTestId("round-indicator")).toContainText("Round 1");
  });
});

test.describe("Local pass-and-play", () => {
  test("four players on one device: privacy hand-offs, a correct and an incorrect arrest, final results", async ({
    page,
  }) => {
    await seedSettings(page, { graphics: "2d" });
    await page.goto("/play/local");
    const names = ["Asha", "Bablu", "Chumki", "Dipu"];
    for (let i = 0; i < 4; i++) await page.getByTestId(`local-name-${i}`).fill(names[i]!);
    await page.getByTestId("start-local").click();

    for (let round = 1; round <= 2; round++) {
      const roles = new Map<string, Role>();
      for (const name of names) {
        const privacy = page.getByTestId("privacy-screen");
        await expect(privacy).toBeVisible();
        await expect(privacy).toContainText(name);
        // While the privacy screen is up, no slip content is visible.
        await expect(page.getByTestId("role-card")).toHaveCount(0);
        await page.getByTestId("privacy-confirm").click();
        roles.set(name, await peekRole(page));
      }
      expect(new Set(roles.values())).toEqual(new Set(["babu", "police", "dakat", "chor"]));
      const police = [...roles].find(([, r]) => r === "police")![0];
      const chor = [...roles].find(([, r]) => r === "chor")![0];
      const innocent = [...roles].find(([, r]) => r === "babu" || r === "dakat")![0];

      await expect(page.getByTestId("privacy-screen")).toContainText(police);
      await page.getByTestId("privacy-police").click();
      const target = round === 1 ? chor : innocent;
      await page.getByTestId(`seat-${target}`).click();
      await page.getByTestId("accuse").click();

      const result = page.getByTestId("round-result");
      await expect(result).toBeVisible();
      await expect(result).toHaveAttribute("data-outcome", round === 1 ? "correct" : "incorrect");
      await page.getByTestId("next-round").click();
    }
    await expect(page.getByTestId("final-results")).toBeVisible();
  });
});
