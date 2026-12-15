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

test("a consumed price intent retires on Home and Log a price starts another contribution", async ({ page }) => {
  await seedSignedIn(page, "A");
  await page.goto("/map/manchester?drink=wine&contribute=price");
  const nearby = page.locator(".logIntentNearbyBtn").first();
  await expect(nearby).toBeVisible({ timeout: 45_000 });
  const price = page.getByRole("textbox", { name: /Price of a wine at/ });
  // A picker re-sort between press and release drops the tap, so only a
  // dropped tap is retried.
  await expect(async () => {
    if (await nearby.isVisible()) await nearby.click({ timeout: 2_000 });
    await expect(price).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect.poll(() => contributeParam(page)).toBeNull();

  await mobileVenueSheet(page).locator(".surfaceNavHome").click();
  await expect(price).toBeHidden();
  await expect.poll(() => contributeParam(page)).toBeNull();
  await expect(page.getByText(/Pick a pub to log a/)).toHaveCount(0);

  await openMapLogAPrice(page);
  // A picker re-sort between press and release drops the tap, so only a
  // dropped tap is retried.
  await expect(async () => {
    if (await nearby.isVisible()) await nearby.click({ timeout: 2_000 });
    await expect(price).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect.poll(() => contributeParam(page)).toBeNull();
});

test("an anonymous price intent stays with the first pub and never gates another", async ({ page }) => {
  await page.goto("/map/manchester?drink=wine");
  await openMapLogAPrice(page);
  const nearby = page.locator(".logIntentNearbyBtn");
  await expect(nearby.nth(1)).toBeVisible();
  const otherVenue = (await nearby.nth(1).locator("span").first().textContent())?.trim();
  expect(otherVenue).toBeTruthy();
  await nearby.first().click();

  const gate = mobileVenueSheet(page).getByRole("heading", { name: "Sign in to add a price" });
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

test("an anonymous price intent retires when a client navigation opens another pub over the gate", async ({ page }) => {
  await page.goto("/map/manchester?drink=wine&contribute=price");
  const nearby = page.locator(".logIntentNearbyBtn");
  await expect(nearby.nth(1)).toBeVisible({ timeout: 45_000 });
  // Learn the second pub's id from its hover prefetch, refused so its detail
  // is not warm and the drawer reopens as a fresh inspector for it.
  const otherDetail = page.waitForRequest((request) => request.url().includes("/api/venue/"));
  await page.route("**/api/venue/**", (route) => route.abort());
  await nearby.nth(1).hover();
  const otherVenueId = decodeURIComponent(new URL((await otherDetail).url()).pathname.split("/").at(-1)!);
  await page.unroute("**/api/venue/**");
  const otherDetailUrl = (url: URL) =>
    url.pathname === `/api/venue/${encodeURIComponent(otherVenueId)}`;
  await page.route(otherDetailUrl, (route) => route.abort());
  await nearby.first().click();

  const gate = mobileVenueSheet(page).getByRole("heading", { name: "Sign in to add a price" });
  await expect(gate).toBeVisible();
  const gatedVenueId = new URL(page.url()).searchParams.get("sel");
  expect(gatedVenueId).toBeTruthy();
  expect(gatedVenueId).not.toBe(otherVenueId);
  expect(contributeParam(page)).toBe("price");

  await page.unroute(otherDetailUrl);
  // The same client navigation a "See on map" link makes: the map stays
  // mounted, keeps the live URL's params and selects the linked pub.
  await page.evaluate((venueId) => {
    const url = new URL(window.location.href);
    url.searchParams.set("sel", venueId);
    (window as unknown as { next: { router: { push: (href: string) => void } } }).next.router.push(`${url.pathname}${url.search}`);
  }, otherVenueId);

  await expect.poll(() => new URL(page.url()).searchParams.get("sel")).toBe(otherVenueId);
  await expect(mobileVenueSheet(page).locator("[data-venue-hero-price]")).toContainText(/\bwine\b/i);
  await expect(mobileVenuePriceButton(page)).toBeVisible();
  await expect(gate).toHaveCount(0);
  await expect.poll(() => contributeParam(page)).toBeNull();
});

test("Back from a gated pub returns to the price picker, which still opens another pub's price door", async ({ page }) => {
  await page.goto("/map/manchester?drink=wine");
  await openMapLogAPrice(page);
  const nearby = page.locator(".logIntentNearbyBtn");
  await expect(nearby.nth(1)).toBeVisible();
  const firstVenue = (await nearby.first().locator("span").first().textContent())?.trim();
  expect(firstVenue).toBeTruthy();
  const picker = page.getByText("Pick a pub to log a price", { exact: true });
  const gate = mobileVenueSheet(page).getByRole("heading", { name: "Sign in to add a price" });

  await nearby.first().click();
  await expect(gate).toBeVisible();
  await expect(mobileVenueSheet(page)).toContainText(firstVenue!);

  await mobileVenueSheet(page).getByRole("button", { name: "Back to Choose a pub" }).click();
  await expect(mobileVenueSheet(page)).toHaveCount(0);
  await expect(picker).toBeVisible();
  expect(contributeParam(page)).toBe("price");

  // The picker re-sorts around the map; take any pub but the first one.
  const another = nearby.filter({ hasNotText: firstVenue! }).first();
  const secondVenue = (await another.locator("span").first().textContent())?.trim();
  expect(secondVenue).toBeTruthy();
  await another.click();
  await expect(gate).toBeVisible();
  await expect(mobileVenueSheet(page)).toContainText(secondVenue!);
  expect(contributeParam(page)).toBe("price");

  await page.goBack();
  await expect(mobileVenueSheet(page)).toHaveCount(0);
  await expect(picker).toBeVisible();
  expect(contributeParam(page)).toBe("price");

  const third = nearby.filter({ hasNotText: secondVenue! }).first();
  const thirdVenue = (await third.locator("span").first().textContent())?.trim();
  expect(thirdVenue).toBeTruthy();
  await third.click();
  await expect(gate).toBeVisible();
  await expect(mobileVenueSheet(page)).toContainText(thirdVenue!);

  await mobileVenueSheet(page).locator(".surfaceNavHome").click();
  await expect(mobileVenueSheet(page)).toHaveCount(0);
  await expect(page.getByText(/Pick a pub to log a/)).toHaveCount(0);
  await expect.poll(() => contributeParam(page)).toBeNull();
});
