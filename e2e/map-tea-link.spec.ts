import { expect, test } from "@playwright/test";

import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { mobileMapShellControl, mobileVenueSheet } from "./helpers/mobileMapShell";

// A shared `drink=tea` link once dropped the drink and priced the pub by its cheapest pint.
test("390px: a plain tea link keeps tea, prices the pub's tea and survives a reload", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await installDeterministicMapBasemap(page);
  await page.goto("/map?drink=tea&sel=venue-cbqtvi");

  const sheet = mobileVenueSheet(page);
  for (const pass of ["link", "reload"]) {
    if (pass === "reload") await page.reload();
    await expect(sheet.getByRole("heading", { name: /J\.J\. Moon/ })).toBeVisible({ timeout: 30_000 });
    await expect(page).toHaveURL(/[?&]drink=soft-drink&sub=soft-drink-tea(?:&|$)/);
    await expect(page).toHaveURL(/[?&]sel=venue-cbqtvi(?:&|$)/);
    await expect(sheet.getByText("Tea - free refills, Cup", { exact: true })).toBeVisible();
    await expect(sheet.getByText("£1.49", { exact: true }).first()).toBeVisible();
    // The closed price details still list the pint. Only the shown price must not be one.
    await expect(sheet.getByText(/Bud Light/).filter({ visible: true })).toHaveCount(0);
  }

  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  const drink = await mobileMapShellControl(page, "drink");
  await expect(drink).toHaveAccessibleName(/Drink shown on the map: Tea$/);
  await drink.click();
  const drinkSheet = page.locator('.mobileSheetPortal[data-sheet-kind="drink"]');
  await expect(drinkSheet.getByRole("button", { name: "Tea", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(drinkSheet.getByRole("status", { name: "Price coverage" })).toContainText("coloured tea pins");
});
