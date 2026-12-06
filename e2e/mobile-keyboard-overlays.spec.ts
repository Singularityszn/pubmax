import { expect, test, type Page } from "@playwright/test";
import { COMMUNITY_SHEET_FIXTURE_MAP_PATH } from "./helpers/communitySheetFixture";
import { openPlanFromMobileMap } from "./helpers/mobileMapShell";
import { pinLondonEvening } from "./helpers/planFirstPint";

test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  serviceWorkers: "block",
});
test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await pinLondonEvening(page, 20);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
  });
});

async function expectDockOwnsBottom(page: Page) {
  await expect(page.locator(".mobileTabBar")).toHaveCSS("opacity", "1");
  const report = await page.evaluate(() => {
    const sheet = document.querySelector(".mobileSharedSheet")!.getBoundingClientRect();
    const nav = document.querySelector(".mobileTabBar")!;
    const band = getComputedStyle(nav, "::before");
    const tab = nav.querySelector("a")!;
    const t = tab.getBoundingClientRect();
    const hit = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2);
    const bandTop = nav.getBoundingClientRect().bottom - Number.parseFloat(band.height);
    return {
      sheetTop: sheet.top,
      sheetBottom: sheet.bottom,
      bandTop,
      bandPaint: band.backgroundColor,
      gapOwner: Boolean(document.elementFromPoint(5, sheet.bottom + 2)?.closest(".mobileTabBar")),
      tabOwnsTap: hit?.closest("a") === tab,
      inert: Boolean(tab.closest("[inert]")),
    };
  });
  expect(report.sheetTop).toBeGreaterThanOrEqual(0);
  expect(Math.abs(report.sheetBottom - report.bandTop)).toBeLessThan(2);
  expect(report.bandPaint).not.toBe("rgba(0, 0, 0, 0)");
  expect(report.gapOwner).toBe(true);
  expect(report.tabOwnsTap).toBe(true);
  expect(report.inert).toBe(false);
}

test("venue and planner sheets preserve primary navigation and Enter submits", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 844 });
  await page.goto(COMMUNITY_SHEET_FIXTURE_MAP_PATH);
  await expect(page.locator('.mobileSheetPortal[data-sheet-kind="venue"]')).toBeVisible();
  await expectDockOwnsBottom(page);
  await page.locator(".mobileSheetPortal .surfaceNavHome").click();
  const planner = page.locator('.mobileSheetPortal[data-sheet-kind="planner"]');
  await openPlanFromMobileMap(page);
  await expect(planner).toBeVisible();
  await expectDockOwnsBottom(page);
  const query = page.locator("#mobile-plan-query");
  await expect(query).toHaveAttribute("enterkeyhint", "go");
  await query.fill("Quiet in Soho");
  await planner.getByRole("spinbutton", { name: "Max each" }).fill("22.50");
  const request = page.waitForRequest((req) => req.url().includes("/api/plans/generate") && req.method() === "POST");
  await query.press("Enter");
  const body = (await request).postDataJSON();
  expect(body.query).toBe("Quiet in Soho");
  expect(body.context.budgetLimitPence).toBe(2250);
});
