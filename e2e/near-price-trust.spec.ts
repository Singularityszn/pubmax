import { expect, test, type Page, type Route } from "./helpers/routeTeardown";

import type { NearPriceTrustResponse } from "../lib/nearPriceTrust";
import { stubSocialAuthProviders } from "./helpers/authDoubles";
import { storeThemeChoice } from "./helpers/themeClock";

test.setTimeout(60_000);

async function fulfillPriceEvidence(route: Route): Promise<void> {
  const response = await route.fetch();
  const body = await response.json() as NearPriceTrustResponse;
  await route.fulfill({ response, json: {
    ...body,
    results: body.results.map((row) => ({
      ...row, publisher: "Evidence publisher", observedAt: "2026-10-09T12:00:00.000Z",
    })),
  } });
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    const url = message.location().url;
    const keylessAuthNoise =
      url.includes("pubmaxx-e2e.supabase.co") ||
      text.includes("wss://pubmaxx-e2e.supabase.co/realtime/");
    if (!keylessAuthNoise) errors.push(text);
  });
  return errors;
}

async function prepareReturningVisitor(page: Page): Promise<void> {
  await stubSocialAuthProviders(page);
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
}

test("Near shows prices before bounded publisher evidence on mobile", async ({ page }) => {
  const errors = watchErrors(page);
  const trustRequests: string[] = [];
  let releaseTrust!: () => void;
  const trustGate = new Promise<void>((resolve) => {
    releaseTrust = resolve;
  });

  await page.setViewportSize({ width: 390, height: 844 });
  await storeThemeChoice(page, "light");
  await prepareReturningVisitor(page);
  await page.route("**/api/near-price-trust**", async (route) => {
    trustRequests.push(route.request().url());
    await trustGate;
    await fulfillPriceEvidence(route);
  });

  const response = await page.goto("/near?patch=soho", { waitUntil: "commit" });
  expect(response?.status()).toBe(200);
  const cards = page.locator(".nmnCard");
  await expect(cards).toHaveCount(5);
  await expect(cards.first().locator(".nmnCardPriceValue")).toBeVisible();
  await expect(cards.first().locator(".nmnCardTrust")).toHaveCount(0);
  await expect(page.locator(".nmnSharePint button")).toHaveCount(0);

  releaseTrust();
  await expect(page.locator(".nmnList > li").first().getByRole("button", { name: /^Share this pint at / })).toBeVisible();
  await expect(page.locator(".nmnCardTrust")).toHaveCount(0);
  await expect(page.locator(".nmnPriceCollected")).toHaveCount(0);
  await expect(page.locator(".nmnList")).not.toContainText("Evidence publisher");

  // Two reads share the route: the drinkers' logged pints for the whole map (#5380),
  // and the bounded publisher evidence for the five cards. Neither names a place.
  const evidenceRequests = trustRequests.filter((url) => new URL(url).searchParams.has("venueId"));
  const loggedRequests = trustRequests.filter((url) => !new URL(url).searchParams.has("venueId"));
  expect(evidenceRequests).toHaveLength(1);
  const trustUrl = new URL(evidenceRequests[0]);
  expect(trustUrl.searchParams.getAll("venueId")).toHaveLength(5);
  expect(trustUrl.search).not.toMatch(/lat|lng|price|borough/i);
  expect(loggedRequests.map((url) => new URL(url).search)).toEqual(["?logged=1"]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await expect(page.locator(".mobileTabBar").filter({ visible: true })).toBeVisible();
  const firstRow = await cards.first().boundingBox();
  const tabBar = await page.locator(".mobileTabBar").filter({ visible: true }).boundingBox();
  expect(firstRow).not.toBeNull();
  expect(tabBar).not.toBeNull();
  const visibleHeight = Math.min(firstRow!.y + firstRow!.height, tabBar!.y) - firstRow!.y;
  expect(visibleHeight).toBeGreaterThanOrEqual(44);

  const firstVenueName = await cards.first().locator(".nmnCardName").textContent();
  await cards.first().click();
  await expect(page).toHaveURL(/\/map(\/[a-z-]+)?\?[^#]*\bsel=/);
  await expect(page.locator(".venueInspector")).toContainText(firstVenueName ?? "");

  expect(errors).toEqual([]);
});

test("Near keeps trust layout usable in dark desktop mode", async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ colorScheme: "dark" });
  await storeThemeChoice(page, "dark");
  await prepareReturningVisitor(page);
  await page.route("**/api/near-price-trust**", fulfillPriceEvidence);

  const response = await page.goto("/near?patch=soho", { waitUntil: "commit" });
  expect(response?.status()).toBe(200);
  await expect(page.locator(".nmnCard")).toHaveCount(5);
  await expect(page.locator(".nmnList > li").first().getByRole("button", { name: /^Share this pint at / })).toBeVisible();
  await expect(page.locator(".nmnCardTrust")).toHaveCount(0);
  await expect(page.locator(".nmnPriceCollected")).toHaveCount(0);
  await expect(page.locator(".nmnList")).not.toContainText("Evidence publisher");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1440);
  expect(errors).toEqual([]);
});
