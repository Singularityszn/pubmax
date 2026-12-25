import { test, expect, type Page } from "@playwright/test";

// Price-first Spill composer E2E (activation report D2). WebGL-agnostic:
// the composer is a DOM panel inside VenueInspector, opened by deep-linking to a
// seed pub's detail sheet (?sel=<id>) and clicking the Prices panel's
// "Log what you paid" button - never a canvas pin click. The door opens on the
// price step; the photo, story, vibes and visibility wait behind the one
// extras disclosure. Mirrors e2e/social-loop.spec.ts / e2e/
// map-story.spec.ts: watchPageErrors, web-first assertions, .count()-guards so an
// empty/altered seed is never a hard failure, no waitForTimeout.

function watchPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  return errors;
}

// Mirrors lib/venues.ts venueGroupingKey + stableVenueIdFromKey (the same tiny,
// stable, public hash e2e/map-story.spec.ts + smoke.spec.ts use) so we can
// deep-link straight to a known seed pub's detail sheet without a canvas click.

// A known seed row from public/data/venues_slim.json ("Arnos Arms") — the same
// stable id smoke.spec.ts deep-links to.

// Open the composer inside the Prices panel and return the panel + form locators.

// The one disclosure that reveals the optional half of the composer.

test.describe("price-first Spill composer", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });
  });

  test("/map?log=1 opens the safe mobile log picker without the full pint dataset", async ({ page }) => {
    const errors = watchPageErrors(page);
    const requests: string[] = [];
    page.on("request", (request) => requests.push(new URL(request.url()).pathname));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.setItem("pubmax-tour-v1-done", "1");
      window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
      window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    });

    const response = await page.goto("/map?log=1");
    expect(response?.status()).toBe(200);

    const fallback = page.locator(".logIntentFallback");
    const form = page.locator("form.dropComposer");
    await expect.poll(async () => Number(await fallback.isVisible()) + Number(await form.isVisible())).toBeGreaterThan(0);
    if (await fallback.isVisible()) {
      await expect(fallback).toContainText("Pick a pub to log a Pint Drop");
      await fallback.getByRole("button").first().click();
    }
    await expect(form).toBeVisible({ timeout: 10_000 });
    // log=1 is a PRICE intent: it opens on the price step, never the camera.
    await expect(form.locator('[data-testid="spill-price-step"]')).toBeVisible();
    await expect(form.locator('[data-testid="spill-camera-step"]')).toHaveCount(0);
    await expect(form.getByRole("group", { name: /quick-add price/i })).toBeVisible();

    await expect
      .poll(async () =>
        page.evaluate(() => performance.getEntriesByName("pubmax:composer-interactive").length),
      )
      .toBeGreaterThan(0);

    const marks = await page.evaluate(() =>
      [
        "pubmax:map-chunk-ready",
        "pubmax:slim-venues-ready",
        "pubmax:composer-mounted",
        "pubmax:composer-interactive",
      ].map((name) => ({ name, count: performance.getEntriesByName(name).length })),
    );
    expect(marks.every((mark) => mark.count > 0)).toBe(true);
    expect(requests).toContain("/data/venues_slim.core.json");
    expect(requests).not.toContain("/data/pint_prices_app_dataset.json");

    expect(errors).toEqual([]);
  });
});
