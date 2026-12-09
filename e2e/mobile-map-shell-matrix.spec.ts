import { expect, test } from "@playwright/test";

test.setTimeout(90_000);

test("venue selection opens exactly one coordinated sheet", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await page.goto("/map?sel=venue-xjf3n0");
  await expect(page.locator('.mobileSheetPortal[data-sheet-kind="venue"]')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".mobileSheetPortal:visible")).toHaveCount(1);
  await expect(page.locator(".mapDrawer.right.open:visible")).toHaveCount(1);
  await expect(page.getByRole("tab", { name: "Overview", exact: true })).toHaveAttribute("aria-selected", "true");
  // Scoped to the venue sheet: the Map controls sheet has a Prices tab too.
  await page
    .locator('.mobileSheetPortal[data-sheet-kind="venue"]')
    .getByRole("tab", { name: "Prices", exact: true })
    .click();
  await expect(page.locator("#venuePanel-pints")).toBeVisible();
  // A tab tap leaves the sheet at the snap the reader chose.
  await expect(page.locator(".mobileSharedSheet")).toHaveClass(/sheet-half/);
});
