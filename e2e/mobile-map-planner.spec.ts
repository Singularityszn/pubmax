import { expect, test } from "@playwright/test";

import { openPlanFromMobileMap } from "./helpers/mobileMapShell";

test("mobile planner maps and hides its route from the bottom sheet", async ({ page }) => {
  // Full mobile route lifecycle: map the line, close to the map, reopen, hide.
  // It legitimately crosses hydration + route recomputation on headless CI, and
  // runs beside other mobile specs, so keep the timeout roomy while still
  // relying on web-first assertions instead of sleeps.
  test.setTimeout(90_000);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });

  const response = await page.goto("/map");
  expect(response?.status()).toBe(200);

  await expect(page.locator(".mapCanvasWrap")).toBeVisible({ timeout: 20_000 });

  await openPlanFromMobileMap(page);
  const planner = page.locator(".mapDrawer.left");
  await expect(planner).toHaveClass(/open/);
  await expect(planner).toHaveClass(/sheet-half/);
  await expect(planner.getByRole("heading", { name: "Plan a pub crawl", level: 2 })).toBeVisible();
  await expect(planner.locator(".controlRail")).toHaveCount(0);
  await expect(planner.getByRole("group", { name: "Crawl mode" })).toHaveCount(0);

  // The route the planner opens on is the one the drawer already holds: on a
  // phone the featured-routes list is deliberately absent, because ControlRail
  // is the DESKTOP planner and mounting it here stacked a second planner under
  // the first inside one bottom sheet (#700, and the comment that says so still
  // sits over its `!mobileViewport` guard in components/PubMap.tsx).
  const mapRoute = planner.getByRole("button", { name: "Map route" });
  await expect(mapRoute).toBeVisible();
  // Mapping the line hands the reader back to the map, so the sheet closes.
  // Retry the tap rather than assert harder on what it produces (AGENTS.md).
  await expect(async () => {
    await mapRoute.click();
    await expect(planner).toHaveCount(0, { timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  const layers = page.locator('.mobileSheetPortal[data-sheet-kind="layers"]');
  await expect(layers).toBeVisible();
  await layers.getByRole("button", { name: /Edit active \d+-stop plan/ }).click();
  await expect(planner).toHaveClass(/open/);

  const reopenedHideLine = planner.getByRole("button", { name: "Hide line" });
  await reopenedHideLine.scrollIntoViewIfNeeded();
  await expect(reopenedHideLine).toBeVisible();
  await reopenedHideLine.click();
  await expect(planner.getByRole("button", { name: "Map route" })).toBeVisible();
});
