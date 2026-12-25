
import { test, expect } from "./helpers/ownClientIp";
import { installVenuePhotoRead } from "./helpers/venuePhotoRead";

// Map story-surface E2E: the band picker DOM overlay (issue #15) and the venue
// sheet's tab system (VenueInspector), including the "Last Pint" getting-home
// tab (issues #19-24). All WebGL-agnostic — these are DOM overlays that sit on
// top of the MapLibre canvas, never assertions on canvas pixels or pin clicks.
//
// Style matches e2e/smoke.spec.ts / e2e/social-loop.spec.ts: watchPageErrors on
// deterministic surfaces, .count()-guarded branches so an empty/filtered state
// is never a failure, web-first (auto-retrying) assertions, no waitForTimeout.

test.beforeEach(async ({ page }) => {
  await installVenuePhotoRead(page, "populated");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

// Mirrors lib/venues.ts venueGroupingKey + stableVenueIdFromKey (same tiny,
// stable, public hash used by e2e/smoke.spec.ts) so we can deep-link straight
// to a known seed pub's detail sheet without depending on canvas pin clicks.

// A known seed row from public/data/pint_prices_app_dataset.json ("Arnos
// Arms") — same stable id smoke.spec.ts deep-links to.
const DOVE_ID = "venue-1p5ftm3";
const DOVE_PRICE_SOURCE =
  "https://www.pint-prices.com/pub/19%20Upper%20Mall,%20London%20W6%209TA/The%20Dove";

// ---------------------------------------------------------------------------
// Venue sheet tabs (components/map/VenueInspector.tsx). Five tabs (Overview,
// Photos, Drinks, Prices, Lore) behind
// role="tablist"/role="tab", with
// roving-tabindex arrow-key navigation per the APG tabs pattern. Deep-link
// straight to a known seed venue (mirrors smoke.spec's sel= precedent) so this
// never depends on a canvas pin click.
test.describe("map / venue sheet tabs", () => {
  test("keeps The Dove price source in the data and shows the price on the map", async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/map?sel=${DOVE_ID}`);

    const overview = page.locator("#venuePanel-overview");
    await expect(overview).toBeVisible();
    await expect(overview).toContainText("£7.25");
    const data = await request.get(`/api/venue/${DOVE_ID}`);
    expect(data.ok()).toBe(true);
    expect((await data.json()).venue.prices).toContainEqual(expect.objectContaining({
      pint_name: "ASAHI",
      price_gbp: 7.25,
      pub_url: DOVE_PRICE_SOURCE,
    }));
    await expect(overview).not.toContainText("Pint Prices");

    const tablist = page.getByRole("tablist", { name: "Venue detail sections" });
    await tablist.getByRole("tab", { name: "Menu", exact: true }).click();
    const menu = page.locator("#venuePanel-menu");
    await menu.getByRole("button", { name: /^Drinks/ }).click();

    const asahi = menu.locator(".drinkRow").filter({ hasText: /Asahi/i }).filter({ hasText: "£7.25" });
    await expect(asahi.first()).toBeVisible();
    await expect(menu).not.toContainText("Pint Prices");
    await expect(menu).not.toContainText(
      "Every drink carries its source",
    );
  });
});
