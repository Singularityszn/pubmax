import { expect, test, type Page } from "@playwright/test";

import { installAuthDoubles } from "./helpers/authDoubles";
import { readPriceSubmission } from "./helpers/priceBill";
import {
  COMMUNITY_SHEET_FIXTURE_VENUE_ID,
} from "./helpers/communitySheetFixture";

test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  viewport: { width: 390, height: 844 },
});

const HATTON = COMMUNITY_SHEET_FIXTURE_VENUE_ID;

test.setTimeout(120_000);

type SubmittedBody = { priceGbp: number; venueId: string; measure: string };

async function interceptSubmit(page: Page, submitted: SubmittedBody[]): Promise<void> {
  await page.route("**/api/pint-drops", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    submitted.push(readPriceSubmission(route.request()) as SubmittedBody);
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        drop: { id: "drop-test", venueId: HATTON, handle: "night_owl", priceGbp: 4.5, measure: "pint" },
      }),
    });
  });
}

async function openVenueSheet(page: Page) {
  const venueSheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await expect(venueSheet).toBeVisible({ timeout: 30_000 });
  const inspector = venueSheet.locator(".venueInspector");
  const expand = venueSheet.getByRole("button", { name: "Expand sheet" });
  await expect
    .poll(async () => (await inspector.isVisible()) || (await expand.isVisible()))
    .toBe(true);
  if (!(await inspector.isVisible()) && (await expand.isVisible())) await expand.click();
  await expect(inspector).toBeVisible();
  return venueSheet;
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
  await page.route("**/api/pint-drops**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ drops: [] }),
    });
  });
});

test("a signed-in drinker logs a price without either photo", async ({ page }) => {
  const submitted: SubmittedBody[] = [];
  const stub = await installAuthDoubles(page);
  await interceptSubmit(page, submitted);
  await page.goto("/");
  await stub.signedInAs("A");

  await page.goto(`/map?sel=${HATTON}`);
  const sheet = await openVenueSheet(page);

  const door = sheet.getByRole("button", { name: "Log what you paid", exact: true });
  const submit = sheet.locator(".dropComposer");
  await expect(async () => {
    if (await door.isVisible()) await door.click({ timeout: 2_000 });
    await expect(submit).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });

  await submit.getByLabel("What did it cost?").fill("4.50");
  await submit.getByRole("button", { name: "Log it" }).click();
  await expect.poll(() => submitted.length).toBe(1);
  expect(submitted).toMatchObject([{ venueId: HATTON, priceGbp: 4.5, measure: "pint" }]);
});
