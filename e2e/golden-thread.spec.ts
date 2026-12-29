import { test, expect } from "./helpers/ownClientIp";
import { watchPageErrors } from "./helpers/pageErrors";

// The Prospect of Whitby has a listed price and a seeded Pint Drop in the browser suite.
const SEED_VENUE_ID = "venue-16pnwmm";

test("venue price-story block renders when a pub is selected via ?sel (§34)", async ({ page }) => {
  const errors = watchPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });

  const response = await page.goto(`/map?sel=${SEED_VENUE_ID}`);
  expect(response?.status()).toBe(200);

  const venueSheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await expect(venueSheet).toBeVisible();
  const inspector = venueSheet.locator(".venueInspector");
  const priceStory = page.locator(".venuePriceStory");

  await expect(inspector).toBeVisible();

  await venueSheet.getByRole("tab", { name: "Prices", exact: true }).click();
  await expect(venueSheet.locator(".mobileSharedSheet")).toHaveClass(/sheet-half/);
  await expect(priceStory).toHaveCount(1);

  await expect(priceStory.getByText("Price history", { exact: true })).toBeVisible();
  await expect(priceStory.locator(".vpsPricePair")).toContainText(/£\d+\.\d{2}/);
  expect(errors).toEqual([]);
});
