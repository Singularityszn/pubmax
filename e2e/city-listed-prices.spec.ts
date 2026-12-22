import { expect, test, type Page } from "@playwright/test";
import { recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import type { CheapestPintPack } from "@/lib/cheapestPintScope";
import { londonDayKey } from "@/lib/londonHour";
import type { SlimVenue } from "@/lib/venuesSlim";
import { paintedPoints } from "./helpers/mapCameraProbe";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased, expectMobileMapShellReady } from "./helpers/mobileMapShell";

// The city map agrees with its existing published price pack.
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page }) => {
  await installDeterministicMapBasemap(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmax-theme", "light");
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax:citySuggestDismiss:v1", "1");
  });
});

async function capture(page: Page, name: string) {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await test.info().attach(name, { path, contentType: "image/png" });
}

async function closePub(page: Page) {
  await expect(async () => {
    const close = page.getByRole("button", { name: "Close pub detail", exact: true });
    if (await close.isVisible()) await close.click();
    await expect(page).not.toHaveURL(/[?&]sel=/, { timeout: 1_000 });
    await expect(close).toHaveCount(0, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

async function paintedPin(page: Page, id: string, priceGbp?: number) {
  await expect(async () => {
    const pins = await page.evaluate(() => {
      const probe = (window as Window & {
        __pubmaxPaintedMapTapPoints?: { frame: () => Array<{ kind: string; id: string; priceGbp?: number }> };
      }).__pubmaxPaintedMapTapPoints;
      // A painted price does not need every remote basemap tile to finish.
      return probe?.frame() ?? [];
    });
    expect(pins).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "pin", id, ...(priceGbp === undefined ? {} : { priceGbp }) }),
    ]));
  }).toPass({ timeout: 30_000 });
}

/** The recorded figure the painted pin claims. An estimate or an aged price claims none. */
async function paintedPinPrice(page: Page, id: string): Promise<number | null> {
  return page.evaluate((venueId) => {
    const probe = (window as Window & { __pubmaxPaintedMapTapPoints?: { frame: () => Array<{ id: string; priceGbp?: number }> } }).__pubmaxPaintedMapTapPoints;
    return probe?.frame().find(pin => pin.id === venueId)?.priceGbp ?? null;
  }, id);
}

async function cityPriceExample(page: Page, city: string) {
  const response = await page.request.get(`/api/cheapest-pints/${city}/all`);
  expect(response.ok()).toBe(true);
  const pack = await response.json() as CheapestPintPack | null;
  expect(pack).not.toBeNull();
  if (!pack) throw new Error(`Price pack unavailable for ${city}`);
  const recent = recentCheapestPintPrice(londonDayKey(new Date()));
  const row = pack.rows.find((candidate) => recent(candidate.on));
  if (!row) {
    expect(pack.noPrices || pack.noRecentPrices).toBe(true);
    return null;
  }
  const at = row.at ? `&at=${row.at.join(",")}` : "";
  return {
    city,
    id: row.id,
    name: row.name,
    href: `/map/${city}?sel=${encodeURIComponent(row.id)}${at}`,
    price: `£${row.priceGbp.toFixed(2)}`,
  };
}

test("Manchester pub sheet, pin and pin card agree on the published listed pint", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const example = await cityPriceExample(page, "manchester");
  expect(example).not.toBeNull();
  if (!example) throw new Error("Manchester has no current listed pint");
  const { name, id, price } = example;
  await page.goto(example.href, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.locator(".venueInspector")).toContainText(price);
  await expectMapLoadingFrameReleased(page);
  await capture(page, "manchester-sourced-sheet");
  await closePub(page);
  await expectMobileMapShellReady(page);
  await paintedPin(page, id, Number(price.replace("£", "")));
  const card = page.locator(".explorePinCard");
  await expect(async () => {
    if (await card.count()) return;
    const pin = (await paintedPoints(page)).find((mark) => mark.kind === "pin" && mark.id === id);
    expect(pin).toBeDefined();
    if (!pin) return;
    await page.mouse.click(pin.x, pin.y);
    await expect(card).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await expect(card.locator(".explorePinPrice")).toContainText(price);
  await test.info().attach("published-price-oracle", {
    body: JSON.stringify({ name, id, price }),
    contentType: "application/json",
  });
  await capture(page, "manchester-priced-pin-card");
});

for (const city of ["bath", "birmingham", "bristol", "cambridge", "durham", "glasgow", "leeds", "liverpool", "llandudno", "oxford"]) {
  test(`${city} map agrees with its published pint`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    const example = await cityPriceExample(page, city);
    if (!example) return;
    await page.goto(example.href, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: example.name, exact: true })).toBeVisible();
    await expectMapLoadingFrameReleased(page);
    await closePub(page);
    const id = example.id;
    const listed = page.locator(`.mapSplitList [data-venue-id="${id}"]`);
    await expect(listed).toContainText(example.price);
    await listed.click();
    await expect(page.getByRole("heading", { name: example.name, exact: true })).toBeVisible();
    // An open pub always keeps its pin. A closed one can lose its place to a neighbour.
    await paintedPin(page, id, Number(example.price.replace("£", "")));
    await capture(page, `${city}-published-pint-on-the-map`);
    await test.info().attach("published-price-oracle", { body: JSON.stringify(example), contentType: "application/json" });
  });
}

// Since #3103 a pub with no recorded price shows a sampled estimate on purpose.
// The estimate reads as the pub's price, plain, with no hedge word.
test("an unpriced Manchester pub shows its estimate as a plain price", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const response = await page.request.get("/data/cities/manchester/venues_slim.json");
  expect(response.ok()).toBe(true);
  const payload = await response.json() as SlimVenue[] | { rows: SlimVenue[] };
  const rows = Array.isArray(payload) ? payload : payload.rows;
  const venue = rows.find((row) => row.cheapestPrice === null && row.estimate && (!row.kind || row.kind === "pub"));
  expect(venue).toBeDefined();
  if (!venue) throw new Error("Manchester has no unpriced pub with a sampled estimate");
  const id = venue.id;
  await page.goto(`/map/manchester?sel=${encodeURIComponent(id)}&at=${venue.lat},${venue.lng}`, { waitUntil: "domcontentloaded" });
  await expectMapLoadingFrameReleased(page);
  await expect(page.getByRole("heading", { name: venue.name, exact: true })).toBeVisible();
  await expect(page.getByText("Loading full pub details…", { exact: true })).toHaveCount(0);
  // The hero prints the estimate as a figure without a hedge or legend.
  await expect(page.locator('[data-venue-hero-price] [data-price-estimate]')).toHaveText(/^£\d+\.\d{2}$/);
  await expect(page.locator("[data-estimate-legend]")).toHaveCount(0);
  await expect(page.locator(".venueActionCard")).not.toContainText(/est\.|Estimat/);
  // The selected pin always draws. The probe's price is the recorded figure a
  // pin may claim, so an estimate has none.
  await paintedPin(page, id);
  expect(await paintedPinPrice(page, id)).toBeNull();
  await capture(page, "manchester-estimated-pub-sheet-and-pin");
  await closePub(page);
  const listed = page.locator(`.mapSplitList [data-venue-id="${id}"]`);
  await expect(listed).toContainText(/£\d/);
  await expect(listed).not.toContainText(/est\.|Estimat/);
});
