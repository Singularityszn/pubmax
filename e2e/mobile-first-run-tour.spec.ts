import { expect, test, type Locator, type Page } from "@playwright/test";

import { priceBandLegendLabel } from "../lib/priceBand";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectHydrated } from "./helpers/streamedPage";

// `/map` opens London, and the tour prints the open city's own band (#3072).
const LONDON = { city: "london" };

async function expectTappable(locator: Locator, label: string): Promise<void> {
  await expect(locator, `${label} should be visible`).toBeVisible();
  const box = await locator.boundingBox();
  expect(box, `${label} should have a layout box`).not.toBeNull();
  if (!box) return;
  expect(box.height, `${label} should meet the 44px tap target`).toBeGreaterThanOrEqual(44);
  expect(box.width, `${label} should meet the 44px tap target`).toBeGreaterThanOrEqual(44);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const root = document.documentElement;
    return Math.ceil(root.scrollWidth - root.clientWidth);
  });
  expect(overflow, "first-run tour should not horizontally overflow").toBeLessThanOrEqual(1);
}

test.describe("mobile first-run tour", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.removeItem("pubmax-tour-v1-done");
      window.localStorage.removeItem("pubmax-tour-v2-done");
      window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
      // DeferredShellExtras holds the tour for 30 s on the web unless this
      // release key says now (components/DeferredShellExtras.tsx).
      window.localStorage.setItem("pubmax:e2e-defer-shell:v1", "now");
    });
  });

  test("presents thumb-safe onboarding controls before first value", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    // The tour covers the map, so the basemap is not what this checks. Live
    // tiles painted in software under the scrim slowed every locator read to
    // 2-3 s on a loaded runner and spent the 30 s budget before the last tap.
    await installDeterministicMapBasemap(page);
    // Map-only gate (lib/firstRunTour.ts); /pubs is a gallery, not the map.
    await page.goto("/map");

    const tour = page.getByRole("dialog", { name: "Pint price colours" });
    await expect(tour).toBeVisible();
    await expect(tour.getByText(priceBandLegendLabel("cheap", LONDON))).toBeVisible();
    await expect(tour.getByText(priceBandLegendLabel("expensive", LONDON))).toBeVisible();
    await expectTappable(tour.getByRole("button", { name: "Skip the tour" }), "tour close");
    await expectTappable(tour.getByRole("button", { name: "Skip", exact: true }), "tour skip");
    await expectTappable(tour.getByRole("button", { name: "Next", exact: true }), "tour next");
    await expectNoHorizontalOverflow(page);

    await tour.getByRole("button", { name: "Skip the tour" }).click();
    await expect(tour).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("pubmax-tour-v2-done"))).toBe("1");
  });

  test("walks the four steps and is done for good", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installDeterministicMapBasemap(page);
    await page.goto("/map");

    const card = page.locator(".tourCard");
    await expect(page.getByRole("dialog", { name: "Pint price colours" })).toBeVisible();
    for (const title of [
      "Paid for a pint? Log it",
      "Tick off your pubs",
      "One link for your mates",
    ]) {
      await card.getByRole("button", { name: "Next", exact: true }).click();
      await expect(page.getByRole("dialog", { name: title })).toBeVisible();
      await expectTappable(card.getByRole("button", { name: "Back", exact: true }), "tour back");
      await expectNoHorizontalOverflow(page);
    }

    await expectTappable(card.getByRole("button", { name: "Got it", exact: true }), "tour confirm");
    await card.getByRole("button", { name: "Got it", exact: true }).click();
    await expect(card).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.localStorage.getItem("pubmax-tour-v2-done"))).toBe("1");
  });

  test("does not cover the dedicated You or Pub Pal onboarding", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmaxx.pub-pal-route-activation.v1", JSON.stringify({
        version: 1,
        activatedAt: new Date().toISOString(),
      }));
    });
    await page.goto("/u/you", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("dialog", { name: "PUBMAXX" })).toHaveCount(0);

    await page.goto("/pal", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("dialog", { name: "PUBMAXX" })).toHaveCount(0);
    // The meeting screen is painted on the server, so its button is tappable
    // before React answers it. A tap in that window does nothing.
    const meet = page.getByRole("button", { name: /Meet your Pub Pal/i });
    await expectHydrated(meet);
    await meet.click();
    await expect(page.getByRole("heading", { name: "Choose your Pub Pal" })).toBeVisible();

    const geometry = await page.evaluate(() => {
      const actions = document.querySelector(".palOnboardingActions")?.getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        actionsRight: actions?.right ?? Number.POSITIVE_INFINITY,
      };
    });
    await expect(page.locator(".mobileTabBar").filter({ visible: true })).toBeHidden();
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    expect(geometry.actionsRight).toBeLessThanOrEqual(390);
  });
});
