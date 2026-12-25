import { expect, test, type Page } from "@playwright/test";

import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapToolbarReady, selectFirstToolbarVenue } from "./helpers/mapToolbar";
import { desktopVenueDrawer, expectSoleDesktopDrawer } from "./helpers/mapSurfaceDrawers";

// Desktop map chrome beside an open pub drawer (QA journeys F04). The drawer's
// focus trap used to make the whole toolbar inert while the bar was drawn at
// full strength, so Search, Filters and the drink button took no click, and a
// drink tray opened first stayed open over the mapped route. The toolbar is an
// exempt surface of that trap from 769px, and the tray closes when a drawer
// opens. The tray may still be reopened beside the drawer, in the free lane.

async function openDesktopMap(page: Page, width: number, height = 900) {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await installDeterministicMapBasemap(page);
  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);
  await expectMapToolbarReady(page);
}

const toolbarIsInert = (page: Page) =>
  page.locator(".mapToolbar").evaluate((node) => node.closest("[inert]") !== null);

test.describe("desktop toolbar beside the venue drawer", () => {
  test.use({ serviceWorkers: "block" });

  test("stays live, and the drink tray closes when the drawer opens", async ({ page }) => {
    test.setTimeout(180_000);
    await openDesktopMap(page, 1440);

    const toolbar = page.locator(".mapToolbar");
    const drinkButton = toolbar.getByRole("button", { name: /^Drink:/ });
    await drinkButton.click();
    await expect(page.locator(".drinkLanePicker")).toBeVisible();
    // With no drawer open the tray has room for the desktop tap handles.
    await expect(page.locator(".drinkTapHandle")).toHaveCount(12);

    await selectFirstToolbarVenue(page, "Princess Louise");
    await expectSoleDesktopDrawer(page, "venue");

    // The tray gave way to the drawer it would have sat beside.
    await expect(page.locator(".drinkLanePicker")).toHaveCount(0);
    await expect(drinkButton).toHaveAttribute("aria-expanded", "false");

    // The bar takes pointer and focus, and the drawer says it is not modal.
    await expect.poll(() => toolbarIsInert(page)).toBe(false);
    await expect(desktopVenueDrawer(page)).not.toHaveAttribute("aria-modal", "true");

    // Reopened beside the drawer, the tray works and clears the drawer's edge.
    await drinkButton.click();
    const tray = page.locator(".drinkLanePicker");
    await expect(tray).toBeVisible();
    // One set of drink choices (F24): no second strip of chips under the tabs.
    // From 1024px the list beside the map (MapSplitList) and the drawer leave
    // the bar a lane of about 368px at 1440, so the twelve choices wrap there:
    // each one stays whole inside the tray, in no more than three rows.
    await expect(page.locator(".mapToolbar .drinkShapeChips")).toHaveCount(0);
    const options = await tray.locator(".drinkLanePickerOption").evaluateAll((nodes) => {
      const box = nodes[0]?.closest(".drinkLanePicker")?.getBoundingClientRect();
      return nodes.map((node) => {
        const rect = node.getBoundingClientRect();
        return {
          top: Math.round(rect.top),
          inside: !!box && rect.left >= box.left - 0.5 && rect.right <= box.right + 0.5,
          clipped: node.scrollWidth > node.clientWidth + 1,
        };
      });
    });
    expect(options.length).toBe(12);
    expect(options.filter((option) => !option.inside || option.clipped)).toEqual([]);
    expect(new Set(options.map((option) => option.top)).size).toBeLessThanOrEqual(3);

    const wine = tray.getByRole("button", { name: "Wine", exact: true });
    await wine.click();
    await expect(wine).toHaveAttribute("aria-pressed", "true");

    const trayBox = await page.locator(".mapToolbar").boundingBox();
    const drawerBox = await desktopVenueDrawer(page).boundingBox();
    expect(trayBox).not.toBeNull();
    expect(drawerBox).not.toBeNull();
    expect(trayBox!.x + trayBox!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    expect(Math.min(trayBox!.x + trayBox!.width, drawerBox!.x + drawerBox!.width) - Math.max(trayBox!.x, drawerBox!.x)).toBeLessThanOrEqual(0);
  });
});
