import { expect, test } from "@playwright/test";

const viewports = [
  { name: "phone", width: 390, height: 844 },
  { name: "desktop", width: 1440, height: 900 },
] as const;

for (const viewport of viewports) {
  test.describe(`map live QA fixes ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });

    test("/map/list opens the venue list on the map", async ({ page }) => {
      const response = await page.goto("/map/list");
      expect(response).not.toBeNull();
      const arrived = new URL(response!.url());
      expect(arrived.pathname).toBe("/map");
      expect(arrived.searchParams.get("list")).toBe("1");
      expect(response!.request().redirectedFrom()?.url()).toMatch(/\/map\/list$/);
      // From 1024px the list beside the map IS the venue list, so the
      // floating List view never opens over the map there
      // (lib/mapSplitListFocus.ts floatingMapListOpen).
      const firstRow =
        viewport.width >= 1024
          ? page.locator("#map-split-list [data-split-row]")
          : page.locator('[id^="map-venue-list-item-"]');
      await expect(firstRow.first()).toBeVisible({ timeout: 30_000 });
      if (viewport.width >= 1024) {
        await expect(page.locator('[id^="map-venue-list-item-"]')).toHaveCount(0);
      }
    });

    test("/map/list Retry reads the pub list again after it failed", async ({ page }) => {
      test.slow();
      let blocked = true;
      const reads: string[] = [];
      await page.route(/venues_slim/, (route) => {
        if (blocked) return route.abort();
        reads.push(route.request().url());
        return route.continue();
      });
      await page.goto("/map/list");
      const desktop = viewport.width >= 1024;
      const failed = page.locator(desktop ? "#map-split-list .mapSplitListFailed" : ".mapVenueListFailed");
      await expect(failed).toBeVisible({ timeout: 30_000 });

      blocked = false;
      const retry = failed.getByRole("button", { name: "Retry" });
      const priced = desktop
        ? page.locator('#map-split-list section[aria-label="Listed pubs and venues"] [data-split-row]')
        : page.locator(".mapVenueListGroup:not(.mapVenueListGroup--unverified) .mapVenueListItem");
      // The phone sheet grows as rows arrive, so a tap can land while it moves.
      await expect(async () => {
        if (await retry.isVisible()) await retry.click({ timeout: 2_000 });
        await expect(priced.first()).toBeVisible({ timeout: 5_000 });
      }).toPass({ timeout: 30_000 });
      await expect(failed).toHaveCount(0);
      expect(reads.length).toBeGreaterThan(0);
    });

  });
}
