import { openMobileMapLayers } from "./helpers/mobileMapShell";

import { test, expect } from "@playwright/test";

test("no-WebGL List offers the pub directory instead of endless loading", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
  await page.goto("/map");
  await expect(page.locator(".mapFallback")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".mapFallbackVenue").first()).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".exploreMapDock")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("fallback-settled.png") });
  const layers = await openMobileMapLayers(page);
  await layers.getByRole("button", { name: "List view of venues on the map" }).click();
  const list = page.locator('.mobileSheetPortal[data-sheet-kind="venue-list"]');
  await expect(list).toBeVisible();
  await expect(list).not.toContainText("Counting them up…");
  await expect(list.getByRole("heading", { name: "Pubs in this view" })).toBeVisible();
  const browse = list.getByRole("link", { name: "Browse all pubs" });
  await expect(browse).toBeVisible();
  await expect(list.locator(".mobileSharedSheet")).toHaveCSS("opacity", "1");
  await expect(browse).toBeInViewport();
  expect((await browse.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.screenshot({ path: testInfo.outputPath("fallback-list-directory.png") });
  await Promise.all([page.waitForURL(/\/pubs$/), browse.click()]);
  await expect(page.locator(".pubsCard").first()).toBeVisible();
});
