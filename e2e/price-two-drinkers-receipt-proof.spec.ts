import { expect, test, type Locator, type Page } from "@playwright/test";

import { installAuthDoubles } from "./helpers/authDoubles";
import {
  COMMUNITY_SHEET_FIXTURE_VENUE_ID,
  COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
} from "./helpers/communitySheetFixture";

/**
 * PROOF SHOTS for the 7 September 2026 cut: two drinkers with two prices are
 * two prices.
 *
 * At 390 and 1440, over The Sir Christopher Hatton with
 * `/api/pint-drops` answered by a route mock in the shape production answers
 * it. The split fixture is the pub Grok read on the 08:37 deploy: £4.50 and
 * £4.70, both public, both in window.
 *
 * Shots land in the gitignored artifacts/proof/price-two-drinkers-receipt/ folder.
 */
test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});

const PROOF = "artifacts/proof/price-two-drinkers-receipt";
const HATTON = COMMUNITY_SHEET_FIXTURE_VENUE_ID;
const DAY_MS = 24 * 60 * 60 * 1000;

const VIEWPORTS = [
  { name: "390", width: 390, height: 844 },
  { name: "1440", width: 1440, height: 900 },
] as const;

type DropRow = Record<string, unknown>;

function row(overrides: DropRow = {}): DropRow {
  return {
    id: "e3f592df-0dc3-434e-a6a4-a154e5358bbc",
    venueId: HATTON,
    handle: "tester",
    drink: "Lager",
    priceGbp: 4.7,
    passedDownNote: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    visibility: "public",
    createdAt: new Date(Date.now() - 2 * DAY_MS).toISOString(),
    pintPhotoUrl: null,
    venuePhotoUrl: null,
    receiptPhotoUrl: null,
    venueName: COMMUNITY_SHEET_FIXTURE_VENUE_NAME,
    venueMapUrl: `/map?sel=${HATTON}`,
    ...overrides,
  };
}

/** The Hatton lane on the 08:37 deploy: one drink, two figures, two drinkers. */
const SPLIT: DropRow[] = [
  row(),
  row({
    id: "drop-2",
    handle: "second_drinker",
    authorityKey: "account-second",
    priceGbp: 4.5,
    createdAt: new Date(Date.now() - 5 * DAY_MS).toISOString(),
  }),
];

async function serveDrops(page: Page, drops: DropRow[]): Promise<void> {
  await page.route("**/api/pint-drops**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ drops }),
    });
  });
}

async function quietPage(page: Page): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
}

/** A React re-render can detach the element between the wait and the shot. */
async function shoot(locator: Locator, path: string): Promise<void> {
  await expect(async () => {
    await locator.first().screenshot({ path });
  }).toPass({ timeout: 20_000 });
}

async function openVenueSheet(page: Page): Promise<Locator> {
  const venueSheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  const desktopInspector = page.locator(".venueInspector").first();
  await expect
    .poll(async () => (await venueSheet.isVisible()) || (await desktopInspector.isVisible()), {
      timeout: 30_000,
    })
    .toBe(true);
  if (!(await venueSheet.isVisible())) return desktopInspector;
  const inspector = venueSheet.locator(".venueInspector");
  const expand = venueSheet.getByRole("button", { name: "Expand sheet" });
  await expect
    .poll(async () => (await inspector.isVisible()) || (await expand.isVisible()))
    .toBe(true);
  if (!(await inspector.isVisible()) && (await expand.isVisible())) await expand.click();
  await expect(inspector).toBeVisible();
  return inspector;
}

for (const viewport of VIEWPORTS) {
  test(`${viewport.name}px: the Overview says both prices and asks which one`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await quietPage(page);
    const stub = await installAuthDoubles(page);
    await serveDrops(page, SPLIT);
    await page.goto("/");
    await stub.signedInAs("A");

    await page.goto(`/map?sel=${HATTON}`);
    const inspector = await openVenueSheet(page);
    if (viewport.width <= 640) await inspector.getByText("Price details", { exact: true }).click();
    // The Overview's price area. Two reports that disagree stand below the
    // pub's estimate and never take its place (#5375).
    const priceArea = inspector.locator('[data-pint-trust="disputed"]:not(.venueActionCard *):not([data-venue-hero-price] *)');
    await expect(priceArea).toBeVisible({ timeout: 30_000 });
    // Both prices, a door for each, and the line that may never stand here.
    await expect(priceArea).toContainText("Drinkers logged £4.50 and £4.70.");
    await expect(priceArea).toContainText("Which did you pay?");
    for (const price of ["£4.50", "£4.70"]) {
      await expect(priceArea.getByRole("button", { name: `Confirm ${price} a pint at ${COMMUNITY_SHEET_FIXTURE_VENUE_NAME}`, exact: true })).toBeVisible();
    }
    await expect(priceArea).not.toContainText("Logged once");
    const hero = inspector.locator("[data-venue-hero-price]").first();
    await expect(hero).toContainText(/£\d+\.\d{2}/);
    await expect(hero).not.toContainText(/£4\.50|£4\.70|Logged once/);
    await expect(hero.locator('[data-pint-trust="disputed"]')).toHaveCount(0);
    await priceArea.scrollIntoViewIfNeeded();
    await shoot(priceArea, `${PROOF}/split-overview-${viewport.name}.png`);
  });

}
