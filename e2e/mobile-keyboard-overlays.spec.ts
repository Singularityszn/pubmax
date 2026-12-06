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

async function expectSheetOwnsBottom(page: Page) {
  await expect(page.locator(".mobileTabBar")).toBeHidden();
  const sheet = await page.locator(".mobileSharedSheet").boundingBox();
  expect(sheet!.y).toBeGreaterThanOrEqual(0);
  expect(Math.abs(sheet!.y + sheet!.height - page.viewportSize()!.height)).toBeLessThan(2);
}

test("venue and planner sheets reach the foot of the screen and Enter submits", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 844 });
  await page.goto(COMMUNITY_SHEET_FIXTURE_MAP_PATH);
  await expect(page.locator('.mobileSheetPortal[data-sheet-kind="venue"]')).toBeVisible();
  await expectSheetOwnsBottom(page);
  await page.locator(".mobileSheetPortal .surfaceNavHome").click();
  const planner = page.locator('.mobileSheetPortal[data-sheet-kind="planner"]');
  await openPlanFromMobileMap(page);
  await expect(planner).toBeVisible();
  await expectSheetOwnsBottom(page);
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
