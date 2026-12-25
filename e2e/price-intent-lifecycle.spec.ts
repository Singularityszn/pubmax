import { expect, test, type Page } from "@playwright/test";

import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { mobileMapShellControl, mobileVenuePriceButton, mobileVenueSheet, tapMapLogPrice } from "./helpers/mobileMapShell";
import { readPriceSubmission } from "./helpers/priceBill";

test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
  });
  await installAuthDoubles(page);
  await installDeterministicMapBasemap(page);
});

const contributeParam = (page: Page) => new URL(page.url()).searchParams.get("contribute");

// "Log a price" in More map controls (the floating create button carried it
// until the five-tab dock, 1 Nov 2026).
async function openMapLogAPrice(page: Page) {
  await tapMapLogPrice(page);
  await expect(page.getByText("Pick a pub to log a price", { exact: true })).toBeVisible({ timeout: 45_000 });
}

test("a Bristol wine intent posts to the wine price lane", async ({ page }) => {
  await seedSignedIn(page, "A");
  const submissions: ReturnType<typeof readPriceSubmission>[] = [];
  await page.route("**/api/price-submit**", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const body = readPriceSubmission(route.request());
    submissions.push(body);
    await route.fulfill({ status: 201, json: {
      price: { venueId: body.venueId, drinkCategory: body.drinkCategory, priceGbp: body.priceGbp, submittedAt: Date.now(), source: "community", corroborations: 1 },
      attribution: { status: "credited", handle: "karan" },
    } });
  });
  await page.goto("/map/bristol?drink=wine&contribute=price");
  const nearby = page.locator(".logIntentNearbyBtn").first();
  await expect(nearby).toBeVisible();
  await nearby.click();
  const price = page.getByRole("textbox", { name: /Price of a wine at/ });
  await expect(price).toBeVisible();
  await expect(page.getByTestId("spill-price-step")).toHaveCount(0);
  await price.fill("6.50");
  await page.locator(".venuePriceSubmit").getByRole("button", { name: "Log it" }).click();
  await expect.poll(() => submissions.length).toBe(1);
  expect(submissions[0]).toMatchObject({ drinkCategory: "wine", priceGbp: 6.5 });
});

test("an anonymous price intent stays with the first pub and never gates another", async ({ page }) => {
  await page.goto("/map/manchester?drink=wine");
  await openMapLogAPrice(page);
  const nearby = page.locator(".logIntentNearbyBtn");
  await expect(nearby.nth(1)).toBeVisible();
  const otherVenue = (await nearby.nth(1).locator("span").first().textContent())?.trim();
  expect(otherVenue).toBeTruthy();
  await nearby.first().click();

  const gate = mobileVenueSheet(page).getByRole("heading", { name: "What did you pay?" });
  await expect(gate).toBeVisible();
  expect(contributeParam(page)).toBe("price");

  await mobileVenueSheet(page).locator(".surfaceNavHome").click();
  await expect(gate).toBeHidden();
  await (await mobileMapShellControl(page, "search")).click();
  await page.locator("#mobileMapSearchInput").fill(otherVenue!);
  await page.getByRole("option", { name: new RegExp(otherVenue!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).first().click();

  await expect(mobileVenueSheet(page)).toContainText(otherVenue!);
  await expect(mobileVenueSheet(page).locator("[data-venue-hero-price]")).toContainText(/\bwine\b/i);
  await expect(mobileVenuePriceButton(page)).toBeVisible();
  await expect(gate).toHaveCount(0);
  await expect.poll(() => contributeParam(page)).toBeNull();
});
