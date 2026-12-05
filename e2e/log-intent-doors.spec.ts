import { expect, test, type Page } from "@playwright/test";

import { installAuthDoubles } from "./helpers/authDoubles";
import { expectSoleDesktopDrawer } from "./helpers/mapSurfaceDrawers";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMobileMapShellReady } from "./helpers/mobileMapShell";

/**
 * The log intent (`/map?log=1`, optionally with `sel=` and `price=`) through
 * doors no other spec drives: a signed-in shared link, the picker's own close,
 * the Explore tab and the desktop drawer. Each way out takes the request off
 * the address. The signed-out gate is in second-drinker-confirm.spec.ts and
 * the phone close-and-return in map-surface-history.spec.ts.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const VENUE_ID = "venue-eltcmh";
const SHARED_LINK = `/map?sel=${VENUE_ID}&log=1&price=6.50`;
const INTENT_KEYS = ["log", "price", "contribute"] as const;

async function quietMap(page: Page, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  await installDeterministicMapBasemap(page);
}

function intentParams(page: Page): string[] {
  const params = new URL(page.url()).searchParams;
  return INTENT_KEYS.filter((key) => params.has(key));
}

test.describe("log intent doors", () => {
  test.use({ serviceWorkers: "block" });

  test("signed in, a shared link offers Log it with the shared price", async ({ page }) => {
    test.slow();
    const stub = await installAuthDoubles(page);
    await quietMap(page, PHONE);
    await page.goto("/");
    await stub.signedInAs("A");

    await page.goto(SHARED_LINK);
    const composer = page.getByRole("form", { name: "Pint Drop composer" });
    await expect(composer).toBeVisible({ timeout: 45_000 });
    await expect(composer.getByLabel("What did it cost?")).toHaveValue("6.50");
    await expect(composer.getByRole("button", { name: "Log it" })).toBeVisible();
    await expect(composer.getByRole("link", { name: "Sign in to post" })).toHaveCount(0);
  });

  test("the nearby picker closes to Explore and takes the request with it", async ({ page }) => {
    test.slow();
    await quietMap(page, PHONE);
    await page.goto("/map?log=1");
    const picker = page.locator(".logIntentFallback");
    await expect(picker).toContainText("Pick a pub to log a Pint Drop", { timeout: 45_000 });

    const sheet = page.getByRole("dialog", { name: "Choose a pub" });
    await sheet.getByRole("button", { name: "Close Choose a pub", exact: true }).click();
    await expect(sheet).toHaveCount(0);
    await expect(picker).toHaveCount(0);
    await expectMobileMapShellReady(page);
    await expect(page.locator(".exploreMapDock")).toBeVisible();
    await expect.poll(() => intentParams(page)).toEqual([]);
  });

  test("the Explore tab is a way out of an open composer", async ({ page }) => {
    test.slow();
    await quietMap(page, PHONE);
    await page.goto(SHARED_LINK);
    const composer = page.getByRole("form", { name: "Pint Drop composer" });
    await expect(composer).toBeVisible({ timeout: 45_000 });

    await page.locator(".mobileTabBar").getByRole("link", { name: "Explore", exact: true }).click();
    await expect(composer).toHaveCount(0);
    await expect(page.locator('.mobileSheetPortal[data-sheet-kind="venue"]')).toHaveCount(0);
    await expectMobileMapShellReady(page);
    await expect(page.locator(".exploreMapDock")).toBeVisible();
    await expect(page).toHaveURL(/\/map#explore$/);
  });

  test("on desktop the shared link opens the venue drawer's composer, and Escape ends the request", async ({ page }) => {
    test.slow();
    await quietMap(page, DESKTOP);
    await page.goto(SHARED_LINK);
    const composer = page.getByRole("form", { name: "Pint Drop composer" });
    await expect(composer).toBeVisible({ timeout: 45_000 });
    await expectSoleDesktopDrawer(page, "venue");
    await expect(composer.getByLabel("What did it cost?")).toHaveValue("6.50");

    await page.keyboard.press("Escape");
    await expect(composer).toHaveCount(0);
    await expect(page.locator(".logIntentFallback")).toHaveCount(0);
    await expect.poll(() => intentParams(page)).toEqual([]);
  });
});
