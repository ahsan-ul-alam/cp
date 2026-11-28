import { expect, test, type Page } from "@playwright/test";
import { peekRole, seedSettings, type Role } from "./helpers";

test("full four-browser online match: lobby, correct + incorrect arrests, final results, rematch", async ({
  browser,
}) => {
  const names = ["Host", "Bina", "Chandu", "Dipu"];
  const pages: Page[] = [];
  for (const name of names) {
    // Four independent browser contexts = four separate players/identities.
    const ctx = await browser.newContext({
      viewport: { width: 412, height: 860 },
      isMobile: true,
      hasTouch: true,
    });
    await seedSettings(ctx, { graphics: "2d" });
    const page = await ctx.newPage();
    pages.push(page);
    void name;
  }
  const [host, ...guests] = pages as [Page, Page, Page, Page];

  // Host creates a room.
  await host.goto("/online");
  await host.getByLabel("Nickname").fill("Host");
  await expect(host.getByTestId("create-room")).toBeEnabled({ timeout: 20_000 });
  await host.getByTestId("create-room").click();
  await expect(host.getByTestId("lobby")).toBeVisible();
  const codeText = await host.getByTestId("room-code").innerText();
  const code = codeText.match(/[A-Z2-9]{6}/)?.[0] ?? "";
  expect(code).toMatch(/^[A-Z2-9]{6}$/);

  // Host configures a 2-round match with no timer.
  await host.getByTestId("open-room-settings").click();
  const settings = host.getByTestId("room-settings");
  await settings.getByRole("radio", { name: "Custom" }).first().click();
  await host.getByTestId("custom-rounds").fill("2");
  await host.getByTestId("custom-rounds").press("Tab");
  await settings.getByRole("radio", { name: "No timer" }).click();
  await host.keyboard.press("Escape");

  // Guests join via the invite link.
  for (let i = 0; i < 3; i++) {
    const g = guests[i]!;
    await g.goto(`/room/${code}`);
    await g.getByLabel("Nickname").fill(names[i + 1]!);
    await g.getByRole("button", { name: "Join Room" }).click();
    await expect(g.getByTestId("lobby")).toBeVisible();
    await g.getByTestId("ready-toggle").click();
  }
  await expect(host.getByTestId("lobby-player")).toHaveCount(4);
  await expect(host.getByTestId("start-game")).toBeEnabled();
  await host.getByTestId("start-game").click();

  for (const p of pages) await expect(p.getByTestId("game-screen")).toBeVisible();

  for (let round = 1; round <= 2; round++) {
    await expect(host.getByTestId("round-indicator")).toContainText(`Round ${round}`);
    const roles = new Map<number, Role>();
    await Promise.all(
      pages.map(async (p, i) => {
        roles.set(i, await peekRole(p));
      }),
    );
    expect(new Set(roles.values())).toEqual(new Set(["babu", "police", "dakat", "chor"]));
    const policeIdx = [...roles].find(([, r]) => r === "police")![0];
    const chorIdx = [...roles].find(([, r]) => r === "chor")![0];
    const innocentIdx = [...roles].find(([, r]) => r === "babu" || r === "dakat")![0];
    const police = pages[policeIdx]!;

    // Everyone else sees the Police thinking; only the Police can accuse.
    for (const [i, p] of pages.entries()) {
      if (i === policeIdx) continue;
      await expect(p.getByTestId("police-thinking")).toBeVisible();
      await expect(p.getByTestId("accuse")).toHaveCount(0);
    }
    const target = names[round === 1 ? chorIdx : innocentIdx]!;
    await police.getByTestId(`seat-${target}`).click();
    await police.getByTestId("accuse").click();

    for (const p of pages) {
      const result = p.getByTestId("round-result");
      await expect(result).toBeVisible();
      await expect(result).toHaveAttribute("data-outcome", round === 1 ? "correct" : "incorrect");
    }
    // Only the host has the "next" control.
    for (const g of guests) await expect(g.getByTestId("next-round")).toHaveCount(0);
    await host.getByTestId("next-round").click();
  }

  for (const p of pages) await expect(p.getByTestId("final-results")).toBeVisible();
  await host.getByTestId("play-again").click();
  for (const p of pages) await expect(p.getByTestId("lobby")).toBeVisible();
  await expect(host.getByTestId("lobby-player")).toHaveCount(4);
});
