import { expect, test, type Page } from "@playwright/test";
import { attachBill, readPriceSubmission } from "./helpers/priceBill";
import { seedSignedInSession } from "./helpers/signedInSession";
import { openVenueSheet } from "./helpers/venueSheet";

/**
 * Price evidence missions on the map sheet and /near.
 *
 * Auth: the signed-in lanes seed a mocked Supabase session (`seedSignedInSession`)
 * so the suite runs keyless in CI, the way playwright.config.ts webServer.env
 * already runs the app.
 */

const SEED_VENUE_ID = "venue-16pnwmm";
const SEED_VENUE_NAME = "Prospect of Whitby";
const E2E_AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";

async function installContributorBoundary(
  page: Page,
  options: {
    failWrite?: boolean;
    missionCategory?: string;
    missionReason?: "missing" | "provisional" | "stale";
  } = {},
): Promise<{
  submitted: Array<{ venueId: string; drinkCategory: string; priceGbp: number; corroborations: number }>;
}> {
  await seedSignedInSession(page, { userId: E2E_AUTH_USER_ID, email: "price-e2e@example.test" });
  const submitted: Array<{
    venueId: string;
    drinkCategory: string;
    priceGbp: number;
    corroborations: number;
  }> = [];

  await page.route("https://pubmaxx-e2e.supabase.co/**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        id: E2E_AUTH_USER_ID,
        aud: "authenticated",
        role: "authenticated",
        email: "price-e2e@example.test",
      }),
    });
  });
  await page.route("**/api/identity/onboarding", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ complete: true, handle: "night_owl" }),
    });
  });
  await page.route("**/api/identity/handle/current", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ handle: "night_owl" }),
    });
  });
  await page.route("**/api/price-missions**", async (route) => {
    const url = new URL(route.request().url());
    const venueId = url.searchParams.get("venueId") ?? SEED_VENUE_ID;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ready",
        mission:
          options.missionReason === "missing"
            ? { venueId, reason: "missing" }
            : {
                venueId,
                reason: options.missionReason ?? "provisional",
                drinkCategory: options.missionCategory ?? "beer",
                observedAt: Date.now() - 3_600_000,
              },
      }),
    });
  });
  await page.route("**/api/price-submit**", async (route) => {
    if (route.request().method() !== "POST") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ prices: [], signals: [] }),
      });
      return;
    }
    if (options.failWrite) {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: "We couldn't log that price. Try again.",
          code: "INTERNAL",
        }),
      });
      return;
    }
    const body = readPriceSubmission(route.request()) as {
      venueId: string;
      drinkCategory: string;
      priceGbp: number;
    };
    const price = {
      venueId: body.venueId,
      drinkCategory: body.drinkCategory,
      priceGbp: body.priceGbp,
      submittedAt: Date.now(),
      source: "community",
      corroborations: 1,
    };
    submitted.push(price);
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        price,
        attribution: { status: "credited", handle: "night_owl" },
        // A beer receipt reads the pint lane's trust as the route read it
        // (lib/priceEvidenceMissions.ts, D07). One report is logged once.
        ...(body.drinkCategory === "beer" ? { pintTrust: "logged-once" } : {}),
      }),
    });
  });
  return { submitted };
}

test.setTimeout(90_000);
test.describe.configure({ mode: "default" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
  });
});

test("the map sheet locks the mission's own drink, not the lane's", async ({ page }) => {
  const boundary = await installContributorBoundary(page, { missionCategory: "wine" });
  await page.goto(`/map?sel=${SEED_VENUE_ID}`);
  const sheet = await openVenueSheet(page);
  const slot = sheet.locator(".pemSlot");
  await expect(slot).toBeVisible();
  await expect(slot.locator(".pemHeading")).toContainText(
    `Check the wine price at ${SEED_VENUE_NAME}`,
  );
  const submit = sheet.locator(".venuePriceSubmit");
  await expect(submit.locator(".vpsubLockedDrink")).toHaveText("Wine");
  await submit.getByRole("textbox").fill("6.80");
  await attachBill(submit);
  await submit.getByRole("button", { name: "Log it" }).click();
  await expect(submit.locator(".vpsubStamp")).toContainText("Price saved.");
  expect(boundary.submitted).toHaveLength(1);
  expect(boundary.submitted[0]?.drinkCategory).toBe("wine");
});
