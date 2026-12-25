import { expect, test, type Locator, type Page } from "@playwright/test";

const DESKTOP = { width: 1440, height: 900 };
// The widest screen the floating List view still opens on. From 1024px the
// venue list is the column beside the map (components/map/MapSplitList.tsx),
// which re-reads the view once the camera settles; the floating list follows
// the camera frame by frame, and these width-specific cases pin that.

async function dismissFirstRunChrome(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
}

async function tabTo(page: Page, target: Locator, maxTabs = 80): Promise<void> {
  for (let index = 0; index < maxTabs; index += 1) {
    if (await target.evaluate((node) => node === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

/**
 * From 1024px the list beside the map is the venue list, and Layers' List view
 * hands keyboard focus to its current row.
 */
async function focusSplitListWithKeyboard(page: Page): Promise<Locator> {
  const layers = page.getByRole("button", { name: /Map layers:/ });
  await expect(layers).toBeVisible({ timeout: 30_000 });
  // The rows land once the map has projected its first view.
  await expect
    .poll(() => page.locator(".mapSplitListRow").count(), { timeout: 90_000 })
    .toBeGreaterThan(0);
  await tabTo(page, layers);
  await page.keyboard.press("Enter");
  const list = page.getByRole("button", { name: "List view" });
  await expect(list).toBeVisible();
  await tabTo(page, list);
  await page.keyboard.press("Enter");

  const focusedVenue = page.locator(".mapSplitList .mapSplitListRow:focus");
  await expect(focusedVenue).toHaveCount(1);
  const venueId = await focusedVenue.getAttribute("data-venue-id");
  expect(venueId).toBeTruthy();
  const venue = page.locator(`.mapSplitListRow[data-venue-id=${JSON.stringify(venueId)}]`);
  await expect(venue).toBeFocused();
  return venue;
}

test.describe("map keyboard and screen-reader venue path", () => {
  test.use({ serviceWorkers: "block" });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await dismissFirstRunChrome(page);
  });

  test("tabs into venue list and opens a named venue without canvas hit-testing", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.goto("/map");

    const firstVenue = await focusSplitListWithKeyboard(page);
    const venueName = (await firstVenue.locator(".mapSplitListRowName").innerText()).trim();
    const venueId = await firstVenue.getAttribute("data-venue-id");
    const accessibleName = await firstVenue.getAttribute("aria-label");

    expect(venueName.length).toBeGreaterThan(0);
    expect(venueId).toBeTruthy();
    expect(accessibleName).toBeNull();
    // A screen reader hears the row's price in its name.
    await expect(firstVenue).toHaveAccessibleName(/£\d+\.\d{2}/);

    await page.keyboard.press("Enter");

    const drawer = page.locator(".mapDrawer.right.open");
    await expect(drawer).toBeVisible();
    await expect
      .poll(() => new URL(page.url()).searchParams.get("sel"))
      .toBe(venueId);
  });
});
