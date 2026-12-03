import { expect, test } from "@playwright/test";

import { resolvedColour } from "./helpers/hitArea";
import { openPlanFromMobileMap } from "./helpers/mobileMapShell";

// Starting a crawl printed "Walking · 0/3 stops" flush against the "Check last
// train" button above it, with nothing between them.

test("the crawl progress line has its own space under the last-train button", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  const response = await page.goto("/map?mode=build&pubs=venue-149rmv7,venue-1vle947");
  expect(response?.status()).toBe(200);

  await expect(page.locator(".mapLoading")).toBeHidden({ timeout: 45_000 });
  if ((await page.locator('.mobileSheetPortal[data-sheet-kind="planner"]').count()) === 0) await openPlanFromMobileMap(page);
  await expect(page.locator(".mapDrawer .routePanel")).toBeVisible({ timeout: 30_000 });

  await page.getByRole("button", { name: "Start this crawl", exact: true }).click();
  const row = page.getByTestId("crawl-progress");
  await expect(row.getByRole("status")).toContainText("stops");

  const gap = await row.evaluate((el) => {
    const previous = el.previousElementSibling;
    const status = el.querySelector(".crawlProgressStatus");
    if (!previous || !status) return null;
    return status.getBoundingClientRect().top - previous.getBoundingClientRect().bottom;
  });
  expect(gap).not.toBeNull();
  expect(gap!).toBeGreaterThanOrEqual(8);

  // Progress uses the shared secondary-text ink, clear of the last-train action.
  const ink = await row.locator(".crawlProgressStatus").evaluate((el) => getComputedStyle(el).color);
  expect(ink).toBe(await resolvedColour(page, ".mapDrawer .routePanel", "var(--color-text-muted)"));
  expect(ink).not.toBe("rgb(224, 179, 74)");
});
