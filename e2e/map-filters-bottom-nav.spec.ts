import { test, expect, type Page } from "@playwright/test";
import { expectMobileMapShellReady, mobileMapShellControl, openNearbyListFromMobileMap } from "./helpers/mobileMapShell";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
});

function primaryNav(page: Page) {
  return page.getByRole("navigation", { name: "Primary" });
}

test.describe("map filters sheet and bottom navigation", () => {
  test("the filters sheet covers the tabs, and closing it returns them and list search", async ({ page }) => {
    await page.goto("/map");
    const filters = await mobileMapShellControl(page, "filters");
    await filters.click();
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]');
    await expect(sheet).toBeVisible();
    await expect(primaryNav(page)).toBeHidden();
    await sheet.getByRole("button", { name: /^Close / }).first().click();
    await expect(sheet).toHaveCount(0);
    await expect(primaryNav(page).getByRole("link", { name: "Explore", exact: true })).toHaveAttribute("aria-current", "page");
    await openNearbyListFromMobileMap(page);
    await expect(page).toHaveURL(/\/nearby$/);
    const input = page.getByRole("searchbox", { name: "Search pubs or areas" });
    await expect(input).toBeVisible();
    await input.fill("White");
    await expect(input).toHaveValue("White");
  });

  test("Explore keeps consent reachable until filters opens", async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.removeItem("pubmaxx:analytics-consent:v1");
      window.sessionStorage.setItem("pubmax:consent-answer-moment:v1", "venue-sheet");
    });
    await page.goto("/map");

    const consent = page.locator(".analyticsConsentPrompt");
    await expect(consent).toBeVisible({ timeout: 30_000 });
    await expectMobileMapShellReady(page);
    await expect(consent.getByRole("button", { name: "No thanks" })).toBeEnabled();

    await (await mobileMapShellControl(page, "filters")).click();
    await expect(page.locator('.mobileSheetPortal[data-sheet-kind="filters"]')).toBeVisible();

    await expect(consent).toBeHidden();
  });
});
