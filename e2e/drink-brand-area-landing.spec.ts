import { expect, test, type Locator, type Page } from "@playwright/test";

import { stubSocialAuthProviders } from "./helpers/authDoubles";
import { expectPubPageListsDrink } from "./helpers/pubPageDrink";

const AREA_SLUG = "victoria";
const AREA_NAME = "Victoria";
const BRAND_SLUG = "guinness";
const BRAND_LABEL = "Guinness";
const LANDING_PATH = `/area/${AREA_SLUG}/drink/${BRAND_SLUG}`;
// Prices change with each harvest, so the test names no pub. It holds the page
// to itself: the answer, the count, the order, the area price and every link.
type FirstRow = { venueId: string; venueName: string; priceLabel: string };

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

async function rowVenueId(row: Locator): Promise<string> {
  const href = await row.locator(".drinkBrandDirectory__venue").getAttribute("href");
  expect(href).toMatch(/^\/pubs\/[^/#]+#ledger$/);
  return decodeURIComponent(href!.slice("/pubs/".length, -"#ledger".length));
}

async function assertLandingContract(page: Page, theme: Theme): Promise<FirstRow> {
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
  const rows = page.locator(".drinkBrandDirectory__row");
  const firstRow = rows.first();

  await expect(heading).toBeVisible();
  await expect(fromPrice).toBeVisible();
  await expect(page.locator(".drinkBrandDirectory__fromPublisher, .drinkBrandDirectory__publisher")).toHaveCount(0);
  await expect(primaryAction).toBeVisible();
  await expect(summary).toHaveText(new RegExp(`^[1-9]\\d* pubs with listed ${BRAND_LABEL} pints\\.$`));

  const first: FirstRow = {
    venueId: await rowVenueId(firstRow),
    venueName: await firstRow.locator(".drinkBrandDirectory__venue").innerText(),
    priceLabel: await firstRow.locator(".drinkBrandDirectory__price").innerText(),
  };
  // The page answers first: "... is <strong>£6.05</strong> at <pub> (checked <date>)."
  await expect(fromPrice).toHaveText(first.priceLabel);
  await expect(page.locator(".drinkBrandDirectory__from")).toContainText(`${first.priceLabel} at ${first.venueName}`);
  await expect(primaryAction).toHaveAttribute("href", expectedMapHref(first.venueId));

  // The list shows 20 pubs at most. The count is every pub.
  const total = Number((await summary.innerText()).match(/^\d+/)?.[0]);
  await expect(rows).toHaveCount(Math.min(total, 20));
  const priceTexts = await rows.locator(".drinkBrandDirectory__price").allTextContents();
  const prices = priceTexts.map((text) => Number(text.replace(/[^\d.]/g, "")));
  expect(prices.every(Number.isFinite), "every ranked price should be numeric").toBe(true);
  for (let index = 1; index < prices.length; index += 1) {
    expect(
      prices[index],
      `row ${index + 1} price should not be below row ${index} price`,
    ).toBeGreaterThanOrEqual(prices[index - 1]!);
  }

  // A pub here with no listed price reads the area price: the middle of the
  // listed prices, printed plainly. Rows are in price order, so the middle is on the page.
  const middle = Math.floor(total / 2);
  expect(middle, "the middle price should be among the rows").toBeLessThan(prices.length);
  const areaMedian = total % 2 ? prices[middle]! : (prices[middle - 1]! + prices[middle]!) / 2;
  const estimate = page.locator(".drinkBrandDirectory__estimate");
  await expect(estimate).toBeVisible();
  await expect(estimate).toHaveText(`Area pint price: £${areaMedian.toFixed(2)}`);

  // The pub's own page lists this drink at the price that this page quotes (#5563).
  await expectPubPageListsDrink(page, `/pubs/${encodeURIComponent(first.venueId)}`, BRAND_LABEL, first.priceLabel);

  const venueIds = new Set<string>();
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

    const venueId = await rowVenueId(row);
    venueIds.add(venueId);
    await expect(contribution).toHaveAttribute("href", expectedContributionHref(venueId));
  }
  expect(venueIds.size, "each pub should have one row").toBe(prices.length);
  return first;
}

async function assertExactMapJourneys(page: Page, venueId: string): Promise<void> {
  const expectedPrimaryPath = expectedMapHref(venueId);
  const expectedRowPath = expectedContributionHref(venueId);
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
    const first = await assertLandingContract(page, "light");
    // URL-only journey proof intentionally stops at Map. It does not wait
    // on private auth, a venue picker, or contribution submission.
    await assertExactMapJourneys(page, first.venueId);
    expect(errors, "landing should not emit browser errors").toEqual([]);
  });
});
