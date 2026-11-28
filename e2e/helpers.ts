import type { BrowserContext, Page } from "@playwright/test";

/** Pre-seed persisted settings (zustand persist format) before the app boots. */
export async function seedSettings(
  ctx: BrowserContext | Page,
  settings: Record<string, unknown>,
  profile?: Record<string, unknown>,
) {
  await ctx.addInitScript(
    ([s, p]) => {
      const base = {
        language: "en",
        masterVolume: 0.8,
        sfxVolume: 0.9,
        music: false,
        muted: true,
        graphics: "2d",
        reducedMotion: "system",
        skipAnimations: true,
        animationSpeed: "fast",
        botDifficulty: "hard",
        offlineRounds: 2,
        offlineGuessTimer: 0,
        showOnLeaderboard: true,
      };
      localStorage.setItem("cp.settings", JSON.stringify({ state: { ...base, ...s }, version: 1 }));
      if (p) localStorage.setItem("cp.profile", JSON.stringify({ state: p, version: 1 }));
    },
    [settings, profile ?? null] as const,
  );
}

export type Role = "babu" | "police" | "dakat" | "chor";

/** Open own slip, read the role, fold it again. */
export async function peekRole(page: Page): Promise<Role> {
  await page.getByTestId("reveal-slip").click();
  const card = page.getByTestId("role-card");
  await card.waitFor();
  const role = (await card.getAttribute("data-role")) as Role;
  await page.getByTestId("fold-slip").click();
  return role;
}
