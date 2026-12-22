import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

import {
  COMMUNITY_SHEET_FIXTURE_MAP_PATH,
  COMMUNITY_SHEET_FIXTURE_VENUE_ID,
  COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
} from "@/e2e/helpers/communitySheetFixture";
import { storeThemeChoice } from "@/e2e/helpers/themeClock";
import { priceBand, priceBandAreaForVenue, priceBandThresholdsFor, type PriceBand } from "@/lib/priceBand";
import type { SlimVenue } from "@/lib/venuesSlim";

// THE PRICE COLOUR LAW (captain, 5 Sept 2026, "I already told you"): RED means
// expensive, YELLOW means affordable and average, GREEN means cheap, and a
// price wears no other colour. lib/priceBand.ts is the one rule. This spec
// holds the venue sheet on the community-sheet fixture pub and the near-you
// rail on /near?patch=soho at 390x844.

const VENUE_ID = COMMUNITY_SHEET_FIXTURE_VENUE_ID;
const DAY_MS = 24 * 60 * 60 * 1000;
// The London thresholds are rebuilt from the price data, so the cases sit on
// and just past each one. A price on a threshold belongs to the lower band.
const LONDON_BANDS = priceBandThresholdsFor({ city: "london" });
const pence = (gbp: number) => Math.round(gbp * 100) / 100;
const COLOUR_CASES = ([
  { price: pence(LONDON_BANDS.cheapMaxGbp - 1), band: "cheap" },
  { price: LONDON_BANDS.cheapMaxGbp, band: "cheap" },
  { price: pence(LONDON_BANDS.cheapMaxGbp + 0.05), band: "average" },
  { price: LONDON_BANDS.averageMaxGbp, band: "average" },
  { price: pence(LONDON_BANDS.averageMaxGbp + 0.05), band: "expensive" },
] as const satisfies ReadonlyArray<{ price: number; band: PriceBand }>).map((sample) => ({
  ...sample,
  label: `£${sample.price.toFixed(2)}`,
}));

async function installColourPriceFixtures(page: Page, prices: readonly number[]): Promise<void> {
  await page.clock.setFixedTime(new Date("2026-11-21T12:00:00Z"));
  const rows: SlimVenue[] = prices.map((price, index) => ({
    id: `venue-colour-fixture-${index}`,
    name: `Colour Fixture ${index + 1}`,
    lat: 51.5136 + index * 0.0001,
    lng: -0.134,
    borough: "Westminster",
    kind: "pub",
    cheapestPrice: price,
    measure: "pint",
    priceSource: "Fixture menu",
    priceObservedAt: "2026-11-20",
  }));
  const { revision } = JSON.parse(await readFile("public/data/venues_slim.json", "utf8")) as { revision: string };
  await page.route(/\/data\/venues_slim\.json(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { revision, rows } }),
  );
  await page.route("**/api/venue/venue-colour-fixture-*", (route) => {
    const id = new URL(route.request().url()).pathname.split("/").pop();
    const row = rows.find((candidate) => candidate.id === id);
    if (!row) throw new Error(`Unknown colour fixture ${id}`);
    return route.fulfill({
      json: {
        venue: {
          prices: [{
            app_price_id: row.id,
            pint_name: "Lager",
            price_gbp: row.cheapestPrice,
            pub_url: "https://example.com/menu",
            scraped_at_values: "2026-11-20T12:00:00Z",
          }],
        },
      },
    });
  });
}

async function dismissFirstRunChrome(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
}

/** The ink a band paints text with on this page, read off a probe element. */
async function bandInk(page: Page, band: PriceBand): Promise<string> {
  return page.evaluate((className) => {
    const probe = document.createElement("span");
    probe.className = className;
    probe.textContent = "£";
    document.body.appendChild(probe);
    const colour = getComputedStyle(probe).color;
    probe.remove();
    return colour;
  }, `priceBand-${band}`);
}

async function expectBand(page: Page, figure: Locator, band: PriceBand): Promise<void> {
  await expect(figure).toBeVisible();
  await expect(figure).toHaveClass(new RegExp(`\\bpriceBand-${band}\\b`));
  for (const other of ["cheap", "average", "expensive"] as const) {
    if (other !== band) await expect(figure).not.toHaveClass(new RegExp(`\\bpriceBand-${other}\\b`));
  }
  const ink = await bandInk(page, band);
  await expect(figure).toHaveCSS("color", ink);
}

test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await storeThemeChoice(page, "light");
  await dismissFirstRunChrome(page);
});

test.describe(`venue sheet on ${COMMUNITY_SHEET_FIXTURE_MAP_PATH}`, () => {
  test("the estimate pill wears its band and prints the figure alone", async ({ page }) => {
    test.setTimeout(120_000);
    await page.route("**/api/pint-drops**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ drops: [] }) }),
    );
    const response = await page.goto(`/map?sel=${VENUE_ID}`);
    expect(response?.status()).toBe(200);

    const sheet = page.locator(".venueInspector").first();
    await expect(sheet).toBeVisible({ timeout: 60_000 });
    await sheet.locator("summary", { hasText: "Price details" }).click();
    const pill = sheet.locator('.trustPill[data-standing="estimate"]');
    await expect(pill).toBeVisible({ timeout: 30_000 });
    await expect(pill).toHaveText(/^£\d+\.\d{2}$/);
    const band = priceBand(Number((await pill.innerText()).slice(1)), priceBandAreaForVenue(VENUE_ID));
    if (band === null) throw new Error("The estimate pill shows no figure a band can read.");
    await expectBand(page, pill, band);
  });

  // One unconfirmed report stands below the estimate without a band (#5375), so the
  // logged price that leads, and wears its band, is one that two drinkers confirmed.
  test("a £4.50 pint two drinkers confirmed here is green, on the sheet and on the phone peek", async ({ page }) => {
    test.setTimeout(120_000);
    const confirmation = {
      confirmationId: "conf-1",
      confirmedAt: new Date(Date.now() - DAY_MS).toISOString(),
      basis: "second_reporter",
      confirmingDropId: "drop-2",
    };
    const drop = {
      id: "e3f592df-0dc3-434e-a6a4-a154e5358bbc",
      venueId: VENUE_ID,
      handle: "tester",
      drink: "Lager",
      priceGbp: 4.5,
      passedDownNote: "",
      era: "",
      provenance: "contributor",
      status: "visible",
      visibility: "public",
      createdAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
      pintPhotoUrl: null,
      venuePhotoUrl: null,
      venueName: COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
      venueMapUrl: `/map?sel=${VENUE_ID}`,
      confirmation,
    };
    const drops = [drop, {
      ...drop,
      id: "drop-2",
      handle: "second_drinker",
      authorityKey: "account-second",
      createdAt: new Date(Date.now() - 3 * DAY_MS).toISOString(),
    }];
    await page.route("**/api/pint-drops**", (route) => {
      const venueId = new URL(route.request().url()).searchParams.get("venueId");
      const body = venueId && venueId !== VENUE_ID ? [] : drops;
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ drops: body }) });
    });
    const response = await page.goto(`/map?sel=${VENUE_ID}`);
    expect(response?.status()).toBe(200);

    await page.locator(".venueInspector summary", { hasText: "Price details" }).first().click();
    const chip = page.locator(`.venueInspector [data-pint-trust="confirmed"][data-venue-id="${VENUE_ID}"]:not([data-venue-hero-price] *)`);
    await expect(chip).toBeVisible({ timeout: 60_000 });
    await expectBand(page, chip.locator(".priceBadge"), "cheap");

    const peek = page.locator('[data-venue-hero-price] [data-pint-trust="confirmed"] .priceBadge');
    await expect(peek).toBeVisible({ timeout: 15_000 });
    await expect(peek).toHaveText("£4.50");
    await expectBand(page, peek, "cheap");
  });
});

test("near: controlled London pints follow docs/PRICE_BANDS.md, cheapest first", async ({ page }) => {
  await installColourPriceFixtures(page, COLOUR_CASES.map((sample) => sample.price).reverse());
  const response = await page.goto("/near?patch=soho", { waitUntil: "commit" });
  expect(response?.status()).toBe(200);
  const cards = page.locator(".nmnCard");
  await expect(cards).toHaveCount(5);

  const figures = page.locator(".nmnCard .nmnCardPriceValue");
  for (const [index, sample] of COLOUR_CASES.entries()) {
    const figure = figures.nth(index);
    await expect(figure).toHaveText(sample.label);
    await expectBand(page, figure, sample.band);
  }
});
