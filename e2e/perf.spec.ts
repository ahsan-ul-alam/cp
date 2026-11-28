import { expect, test } from "@playwright/test";
import { seedSettings } from "./helpers";

/**
 * Indicative 3D performance probe (run with PERF=1). Chromium's CPU is throttled 4× to
 * approximate a budget Android phone; note headless Chromium renders WebGL in software
 * (SwiftShader), so absolute numbers are pessimistic — compare tiers, not devices.
 */
test.skip(!process.env.PERF, "performance probe only on demand");

for (const tier of ["low", "medium", "high"] as const) {
  test(`3D desk at ${tier} tier: frame pacing during shuffle, GPU idle afterwards`, async ({
    page,
  }) => {
    await seedSettings(page, {
      graphics: tier,
      skipAnimations: false,
      animationSpeed: "slow",
      offlineRounds: 1,
    });
    // Count WebGL draw calls so we can see whether the scene keeps rendering while idle.
    await page.addInitScript(() => {
      const w = window as unknown as { __draws: number };
      w.__draws = 0;
      for (const proto of [WebGLRenderingContext.prototype, WebGL2RenderingContext.prototype]) {
        for (const fn of ["drawElements", "drawArrays"] as const) {
          const orig = proto[fn] as (...a: unknown[]) => void;
          (proto as unknown as Record<string, unknown>)[fn] = function (
            this: unknown,
            ...args: unknown[]
          ) {
            w.__draws++;
            return orig.apply(this, args);
          };
        }
      }
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.goto("/play/bots");
    await page.getByTestId("start-bots").click();
    await expect(page.locator(`[data-testid="table-3d"][data-tier="${tier}"]`)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId("game-screen")).toHaveAttribute("data-phase", "SHUFFLING", {
      timeout: 30_000,
    });

    const frames = await page.evaluate(
      () =>
        new Promise<number[]>((resolve) => {
          const ts: number[] = [];
          const start = performance.now();
          const tick = (t: number) => {
            ts.push(t);
            if (t - start < 2500) requestAnimationFrame(tick);
            else resolve(ts.slice(1).map((v, i) => v - ts[i]!));
          };
          requestAnimationFrame(tick);
        }),
    );
    frames.sort((a, b) => a - b);
    const p = (q: number) => frames[Math.min(frames.length - 1, Math.floor(q * frames.length))]!;
    const fps = 1000 / (frames.reduce((a, b) => a + b, 0) / frames.length);

    await expect(page.getByTestId("reveal-slip")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(1500); // let transitions settle
    const before = await page.evaluate(() => (window as unknown as { __draws: number }).__draws);
    await page.waitForTimeout(3000);
    const idleDraws =
      (await page.evaluate(() => (window as unknown as { __draws: number }).__draws)) - before;
    const dpr = await page.evaluate(() => {
      const c = document.querySelector("canvas")!;
      return +(c.width / c.clientWidth).toFixed(2);
    });

    console.log(
      `[perf ${tier}] shuffle: ~${fps.toFixed(1)} fps, frame p50 ${p(0.5).toFixed(1)} ms, p95 ${p(0.95).toFixed(1)} ms | canvas DPR ${dpr} | idle draw calls in 3 s: ${idleDraws}`,
    );
    if (tier === "low") expect(idleDraws).toBe(0); // low tier must let the GPU sleep while waiting
  });
}
