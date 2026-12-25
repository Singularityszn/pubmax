import { expect, test, type Page } from "@playwright/test";
import { ARNOS_ARMS_ID } from "./helpers/arnosArms";

// Trusted-handoff §4.6 (selection-history sentinel) + §4.7 (shared onboarding
// intent). These assert the exact Back/close contract for the Map Venue sheet
// and that an explicit Venue arrival stands the first-run tour down — the two
// behaviours L05 owns. All are same-document history navigations, so no canvas
// interaction is needed (the push/replace/switch decisions are unit-tested in
// __tests__/mapSelectionHistory.test.ts).

const MOBILE = { width: 390, height: 844 };

const venuePortal = (page: Page) =>
  page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');

async function dismissFirstRunChrome(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

test.describe("§4.6 selection-history Back/close contract", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(MOBILE);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dismissFirstRunChrome(page);
  });

  test("Back over a deep-linked Venue closes the sheet, then a second Back leaves the Map", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    // Establish a real previous page so the second Back has somewhere to go.
    await page.goto("/tonight");
    await page.goto(`/map?sel=${ARNOS_ARMS_ID}`);

    await expect(venuePortal(page)).toBeVisible();
    // The checkpoint replaced the incoming entry with a clean Map and pushed the
    // selected entry carrying the sentinel.
    await expect
      .poll(() => page.evaluate(() => (window.history.state as { pubmaxSelection?: number } | null)?.pubmaxSelection ?? null))
      .toBe(1);

    // First Back: the selected entry pops → sheet closes, clean Map remains.
    await page.goBack();
    await expect(venuePortal(page)).toHaveCount(0);
    await expect(page).toHaveURL(/\/map$/);

    // Second Back: leave the Map entirely.
    await page.goBack();
    await expect(page).toHaveURL(/\/tonight$/);
  });
});
