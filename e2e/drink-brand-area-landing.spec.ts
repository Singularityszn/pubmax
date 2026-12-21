import { expect, test, type Page } from "@playwright/test";

import { stubSocialAuthProviders } from "./helpers/authDoubles";

const AREA_SLUG = "victoria";
const AREA_NAME = "Victoria";
const BRAND_SLUG = "guinness";
const BRAND_LABEL = "Guinness";
const LANDING_PATH = `/area/${AREA_SLUG}/drink/${BRAND_SLUG}`;
// The Alma's borough-map-only price is ineligible. The independent fixture
// keeps the remaining order and checks each rendered URL.
const CHECKED_VICTORIA_GUINNESS_FIXTURE = {
  totalPricedVenues: 16,
  firstRow: {
    venueId: "venue-s4j91a",
    venueName: "Adam & Eve (St James)",
    priceLabel: "£6.35",
  },
  orderedVenueIds: [
    "venue-s4j91a",
    "venue-pelryu",
    "venue-18vbvjc",
    "venue-brpr9s",
    "venue-1rvq067",
    // Ties sort by name (lib/pricedLanding.ts): this pub is "The Pineapple".
    "venue-ra82d1",
    "venue-vpuut8",
    "venue-1gefp76",
    "venue-1rrqimj",
    "venue-14xhi57",
    "venue-f7pmqo",
    "venue-i9us8j",
    "venue-1a6n6da",
    "venue-gugv4t",
    "venue-1xb7r7i",
    "venue-ukflm",
  ],
} as const;

type Theme = "light" | "dark";

function watchBrowserErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`console: ${message.text()}`);
  });
  return errors;
}

async function setLandingState(page: Page, theme: Theme): Promise<void> {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
  // Keep auth and analytics browser calls inside the deterministic keyless test
  // boundary. The product still mounts its real providers, but this proof does
  // not depend on a network-only Supabase project or Vercel runtime endpoint.
  await page.route("https://pubmaxx-e2e.supabase.co/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: "{}",
    }),
  );
  await stubSocialAuthProviders(page);
  await page.routeWebSocket("wss://pubmaxx-e2e.supabase.co/realtime/v1/websocket**", () => {});
  await page.addInitScript((nextTheme) => {
    localStorage.setItem("pubmax-theme", nextTheme);
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  }, theme);
}

// Never ?q=<area name>: `q` is a free-text VENUE filter, so an area name
// narrows the map to whatever pubs happen to carry those words. The arrival is
// a pub. `?brand=` alone: decodeDrinkLens fills the category from the brand,
// and PubMap excludes beer from the selected lens.
function expectedMapHref(venueId: string): string {
  const params = new URLSearchParams({ sel: venueId, brand: BRAND_SLUG });
  return `/map?${params.toString()}`;
}

function expectedContributionHref(venueId: string): string {
  return `${expectedMapHref(venueId)}&log=1`;
}

async function assertLandingContract(page: Page, theme: Theme): Promise<void> {
  const response = await page.goto(LANDING_PATH, { waitUntil: "domcontentloaded" });
  expect(response?.status()).toBe(200);
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

  const heading = page.getByRole("heading", {
    level: 1,
    name: `Cheapest ${BRAND_LABEL} pints in ${AREA_NAME}`,
    exact: true,
  });
  const fromPrice = page.locator(".drinkBrandDirectory__from strong");
  const summary = page.locator(".drinkBrandDirectory__summary");
  const primaryAction = page.getByRole("link", {
    name: `Open the cheapest ${AREA_NAME} pint on the map`,
    exact: true,
  });

  await expect(heading).toBeVisible();
  await expect(fromPrice).toBeVisible();
  await expect(page.locator(".drinkBrandDirectory__fromPublisher, .drinkBrandDirectory__publisher")).toHaveCount(0);
  await expect(summary).toBeVisible();
  await expect(primaryAction).toBeVisible();
  // The page answers first: "... is <strong>£6.35</strong> at <pub> (checked <date>)."
  await expect(fromPrice).toHaveText(CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.priceLabel);
  await expect(page.locator(".drinkBrandDirectory__from")).toContainText(
    `${CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.priceLabel} at ${CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.venueName}`,
  );
  await expect(summary).toHaveText(
    `${CHECKED_VICTORIA_GUINNESS_FIXTURE.totalPricedVenues} pubs with listed ${BRAND_LABEL} pints.`,
  );
  await expect(primaryAction).toHaveAttribute(
    "href",
    expectedMapHref(CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.venueId),
  );

  const rows = page.locator(".drinkBrandDirectory__row");
  await expect(rows).toHaveCount(CHECKED_VICTORIA_GUINNESS_FIXTURE.orderedVenueIds.length);
  expect(
    await rows.count(),
    "rendered row count should match the checked Victoria/Guinness pub ids",
  ).toBe(CHECKED_VICTORIA_GUINNESS_FIXTURE.orderedVenueIds.length);
  const summaryVenueCount = Number((await summary.innerText()).match(/^\d+/)?.[0]);
  expect(summaryVenueCount, "collection summary count should be numeric").toBe(
    CHECKED_VICTORIA_GUINNESS_FIXTURE.totalPricedVenues,
  );
  expect(
    summaryVenueCount,
    "collection summary should include every rendered Ledger row within its row cap",
  ).toBeGreaterThanOrEqual(await rows.count());
  expect(
    CHECKED_VICTORIA_GUINNESS_FIXTURE.totalPricedVenues,
    "governed total should include every rendered Ledger row within its row cap",
  ).toBeGreaterThanOrEqual(CHECKED_VICTORIA_GUINNESS_FIXTURE.orderedVenueIds.length);
  expect(CHECKED_VICTORIA_GUINNESS_FIXTURE.orderedVenueIds[0]).toBe(
    CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.venueId,
  );
  const priceTexts = await rows.locator(".drinkBrandDirectory__price").allTextContents();
  const prices = priceTexts.map((text) => Number(text.replace(/[^\d.]/g, "")));
  expect(prices.every(Number.isFinite), "every ranked price should be numeric").toBe(true);
  for (let index = 1; index < prices.length; index += 1) {
    expect(
      prices[index],
      `row ${index + 1} price should not be below row ${index} price`,
    ).toBeGreaterThanOrEqual(prices[index - 1]!);
  }
  await expect(fromPrice).toHaveText(CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.priceLabel);

  // A pub here with no listed price reads the area price: the middle of the
  // listed prices, every one of them on the page, printed plainly.
  const middle = Math.floor(prices.length / 2);
  const areaMedian = prices.length % 2 ? prices[middle]! : (prices[middle - 1]! + prices[middle]!) / 2;
  const estimate = page.locator(".drinkBrandDirectory__estimate");
  await expect(estimate).toBeVisible();
  await expect(estimate).toHaveText(`Area pint price: £${areaMedian.toFixed(2)}`);

  const firstRow = rows.first();
  const firstVenue = firstRow.locator(".drinkBrandDirectory__venue");
  const firstContribution = firstRow.getByRole("link", { name: "Log this price", exact: true });
  const firstLedgerHref = `/pubs/${encodeURIComponent(CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.venueId)}#ledger`;
  const firstContributionHref = expectedContributionHref(
    CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.venueId,
  );
  await expect(firstVenue).toHaveText(CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.venueName);
  await expect(firstVenue).toHaveAttribute("href", firstLedgerHref);
  await expect(firstRow.locator(".drinkBrandDirectory__price")).toHaveText(
    CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.priceLabel,
  );
  await expect(firstContribution).toHaveAttribute("href", firstContributionHref);

  for (let index = 0; index < await rows.count(); index += 1) {
    const row = rows.nth(index);
    const venue = row.locator(".drinkBrandDirectory__venue");
    const pint = row.locator(".drinkBrandDirectory__pint");
    const contribution = row.getByRole("link", { name: "Log this price", exact: true });
    const price = row.locator(".drinkBrandDirectory__price");

    await expect(venue, `row ${index + 1} pub should be visible`).toBeVisible();
    await expect(pint, `row ${index + 1} pint should be visible`).toBeVisible();
    await expect(contribution, `row ${index + 1} log action should be visible`).toBeVisible();
    await expect(price, `row ${index + 1} price should be visible`).toBeVisible();

    const expectedVenueId = CHECKED_VICTORIA_GUINNESS_FIXTURE.orderedVenueIds[index];
    expect(expectedVenueId, `row ${index + 1} should have a checked fixture identity`).toBeDefined();
    if (!expectedVenueId) continue;
    const expectedLedgerHref = `/pubs/${encodeURIComponent(expectedVenueId)}#ledger`;
    const contributionHref = expectedContributionHref(expectedVenueId);
    await expect(venue, `row ${index + 1} pub should match governed fixture order`).toHaveAttribute(
      "href",
      expectedLedgerHref,
    );
    await expect(contribution).toHaveAttribute("href", contributionHref);
  }
}

async function assertExactMapJourneys(page: Page): Promise<void> {
  const expectedPrimaryPath = expectedMapHref(
    CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.venueId,
  );
  const expectedRowPath = expectedContributionHref(
    CHECKED_VICTORIA_GUINNESS_FIXTURE.firstRow.venueId,
  );
  const assertPath = (expected: string) => {
    const current = new URL(page.url());
    expect(`${current.pathname}${current.search}`).toBe(expected);
  };

  const primaryAction = page.getByRole("link", {
    name: `Open the cheapest ${AREA_NAME} pint on the map`,
    exact: true,
  });
  await Promise.all([
    page.waitForURL(
      (url) => `${url.pathname}${url.search}` === expectedPrimaryPath,
      { waitUntil: "commit" },
    ),
    primaryAction.click(),
  ]);
  assertPath(expectedPrimaryPath);

  await page.goto(LANDING_PATH, { waitUntil: "domcontentloaded" });
  const firstContribution = page
    .locator(".drinkBrandDirectory__row")
    .first()
    .getByRole("link", { name: "Log this price", exact: true });
  await Promise.all([
    page.waitForURL(
      (url) => `${url.pathname}${url.search}` === expectedRowPath,
      { waitUntil: "commit" },
    ),
    firstContribution.click(),
  ]);
  assertPath(expectedRowPath);
}

test.describe("governed brand area landing", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    hasTouch: true,
    isMobile: true,
  });

  test("lists the governed prices, labels the area estimate and opens the map", async ({ page }) => {
    test.setTimeout(90_000);
    const errors = watchBrowserErrors(page);
    await setLandingState(page, "light");
    await assertLandingContract(page, "light");
    // URL-only journey proof intentionally stops at Map. It does not wait
    // on private auth, a venue picker, or contribution submission.
    await assertExactMapJourneys(page);
    expect(errors, "landing should not emit browser errors").toEqual([]);
  });
});
