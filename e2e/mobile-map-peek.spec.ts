import { expect, test, type Page } from "@playwright/test";

import { paintedPoints } from "./helpers/mapCameraProbe";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMobileMapShellReady, mobileMapShellControl } from "./helpers/mobileMapShell";
import { storeThemeChoice } from "./helpers/themeClock";

test.use({ serviceWorkers: "block" });

async function openExplore(page: Page) {
  await installDeterministicMapBasemap(page);
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await page.goto("/map/london");
  await expectMobileMapShellReady(page);
}

for (const theme of ["light", "dark"] as const) {
  test(`a pub pin opens one dismissible card in ${theme}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await storeThemeChoice(page, theme);
    await openExplore(page);
    const card = page.locator(".explorePinCard");
    await expect(card).toHaveCount(0);

    let picked = "";
    const selectPricedPin = async () => {
      await expect(async () => {
        if (await card.count()) return;
        const pins = await paintedPoints(page);
        const pin = pins.find((mark) => mark.kind === "pin" && mark.freshPrice);
        const target = pin ?? pins.find((mark) => mark.kind === "cluster");
        expect(target).toBeDefined();
        if (!target) return;
        picked = target.id;
        await page.mouse.click(target.x, target.y);
        await expect(card).toHaveCount(1, { timeout: 1_000 });
      }).toPass({ timeout: 45_000 });
    };

    await selectPricedPin();
    await expect(card.locator("strong")).toHaveText(/\S/);
    await expect(card.locator(".explorePinPrice")).toHaveText(/^£\d+(?:\.\d{2})?$/);
    await expect(card.getByRole("link", { name: /Walking directions/ })).toHaveAttribute("href", /walking/);
    await expect(card.getByRole("button", { name: "Plan a night" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Find pubs", exact: true })).toHaveCount(0);
    const cardBox = (await card.boundingBox())!;
    const dockBox = (await page.locator(".exploreMapDock").boundingBox())!;
    expect(cardBox.y + cardBox.height).toBeLessThanOrEqual(dockBox.y);
    await page.locator(".maplibregl-ctrl-attrib-button").click({ trial: true });
    await expect(page.locator('.mobileSheetPortal[data-sheet-kind="venue"]')).toHaveCount(0);

    await card.getByRole("button", { name: "Dismiss selected pub" }).click();
    await expect(card).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Find pubs", exact: true })).toBeVisible();
    await selectPricedPin();
    await card.locator(".explorePinOpen").click();
    await expect(page.locator('.mobileSheetPortal[data-sheet-kind="venue"]')).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]sel=${picked}(?:&|$)`));
    await expect(card).toHaveCount(0);
  });
}

test("the map list remains reachable from Layers and returns to Explore", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openExplore(page);
  const more = await mobileMapShellControl(page, "more");
  await more.click();
  const layerSheet = page.locator('.mobileSheetPortal[data-sheet-kind="layers"]');
  await layerSheet.getByRole("tab", { name: "Layers" }).click();
  await layerSheet.getByRole("button", { name: "List view of venues on the map" }).click();
  const list = page.locator('.mobileSheetPortal[data-sheet-kind="venue-list"]');
  await expect(list.getByRole("heading", { name: "Pubs in this view" })).toBeVisible();
  await list.getByRole("button", { name: "Close and return to the London map" }).click();
  await expect(list).toHaveCount(0);
  await expectMobileMapShellReady(page);
});
