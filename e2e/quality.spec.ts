import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { seedSettings } from "./helpers";

const PAGES = [
  "/",
  "/online",
  "/play/bots",
  "/play/local",
  "/settings",
  "/how-to-play",
  "/leaderboard",
];

async function axe(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    // The WebGL canvas is decorative; the same information is available in DOM controls.
    .exclude("canvas")
    .analyze();
  const serious = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  for (const v of results.violations) {
    console.log(
      `[axe ${label}] ${v.impact} ${v.id}: ${v.help} (${v.nodes.length}) e.g. ${v.nodes[0]?.target.join(" ")}`,
    );
  }
  return serious;
}

for (const lang of ["bn", "en"] as const) {
  test(`accessibility (axe, WCAG 2.1 AA) — menus in ${lang}`, async ({ page }) => {
    await seedSettings(
      page,
      { language: lang, graphics: "2d" },
      { name: "রাজু", avatar: "kite", localNames: ["", "", "", ""] },
    );
    const failures: string[] = [];
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(500);
      for (const v of await axe(page, `${lang} ${path}`)) failures.push(`${path}: ${v.id}`);
    }
    expect(failures).toEqual([]);
  });
}

test("accessibility — lobby and in-game screen", async ({ page }) => {
  await seedSettings(
    page,
    { language: "bn", graphics: "2d" },
    { name: "রাজু", avatar: "kite", localNames: ["", "", "", ""] },
  );
  await page.goto("/online");
  await expect(page.getByTestId("create-room")).toBeEnabled({ timeout: 20_000 });
  await page.getByTestId("create-room").click();
  await expect(page.getByTestId("lobby")).toBeVisible();
  await page.waitForTimeout(400);
  const lobby = await axe(page, "lobby");

  await page.goto("/play/bots");
  await page.getByTestId("start-bots").click();
  await expect(page.getByTestId("reveal-slip")).toBeVisible({ timeout: 30_000 });
  const game = await axe(page, "game");
  await expect(page.getByTestId("game-mute")).toBeVisible();
  expect([...lobby, ...game].map((v) => v.id)).toEqual([]);
});

const VIEWPORTS = [
  { name: "small-phone", width: 320, height: 568 },
  { name: "landscape-phone", width: 740, height: 360 },
  { name: "tablet", width: 820, height: 1180 },
];

for (const vp of VIEWPORTS) {
  test(`no horizontal scrolling at ${vp.name} (${vp.width}×${vp.height})`, async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      hasTouch: true,
    });
    await seedSettings(
      ctx,
      { language: "bn", graphics: "2d" },
      { name: "রাজু", avatar: "kite", localNames: ["", "", "", ""] },
    );
    const page = await ctx.newPage();
    const overflow: string[] = [];
    for (const path of PAGES) {
      await page.goto(path);
      await page.waitForTimeout(300);
      const w = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (w > 1) overflow.push(`${path} (+${w}px)`);
    }
    await page.goto("/play/bots");
    await page.getByTestId("start-bots").click();
    await expect(page.getByTestId("game-screen")).toBeVisible();
    await expect(page.getByTestId("reveal-slip")).toBeVisible({ timeout: 30_000 });
    // Every seat badge and the action button must be inside the viewport.
    const outside = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-testid^="seat-"], [data-testid="reveal-slip"], [data-testid="game-mute"]',
        ),
      ]
        .map((el) => ({ id: el.getAttribute("data-testid"), r: el.getBoundingClientRect() }))
        .filter(
          ({ r }) =>
            r.left < -1 ||
            r.right > window.innerWidth + 1 ||
            r.top < -1 ||
            r.bottom > window.innerHeight + 1,
        )
        .map(({ id }) => id),
    );
    await page.screenshot({ path: `test-results/screens/game-${vp.name}.png` });
    await ctx.close();
    expect({ overflow, outside }).toEqual({ overflow: [], outside: [] });
  });
}
