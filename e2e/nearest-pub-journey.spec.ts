import { expect, test, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

import type { CheapestPintPack, CheapestPintRow } from "../lib/cheapestPintScope";
import type { SlimVenue } from "../lib/venuesSlim";
import { COMMUNITY_SHEET_FIXTURE_VENUE_ID, COMMUNITY_SHEET_FIXTURE_VENUE_NAME } from "./helpers/communitySheetFixture";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { expectMapLoadingFrameReleased, mobileMapShellControl, routeTubeStatus } from "./helpers/mobileMapShell";
import { expectStreamedPageSettled } from "./helpers/streamedPage";

test.use({
  serviceWorkers: "block",
  storageState: { cookies: [], origins: [] },
  hasTouch: true,
  screenshot: "only-on-failure",
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});

const OBSERVED_ON = new Date().toISOString().slice(0, 10);
const HERE = { latitude: 51.5136, longitude: -0.1365 };
// These known venue IDs let the final selection open the real venue endpoint.
// Coordinates, feature flags and prices below are synthetic network fixtures.
const UNPRICED = { id: COMMUNITY_SHEET_FIXTURE_VENUE_ID, name: COMMUNITY_SHEET_FIXTURE_VENUE_NAME };
const CHEAP = { id: "venue-1vle947", name: "The Sir Christopher Hatton" };
const SAVES_KEY = "pubmax:savedPubs:v1";
const INTENT_KEY = "pubmax:planning-intent:v1";

function fixturePub(id: string, name: string, north: number, price: number | null, garden = false): SlimVenue {
  return {
    id, name, lat: HERE.latitude + north, lng: HERE.longitude,
    kind: "pub", borough: "Westminster", cheapestPrice: price,
    ...(price !== null ? { priceSource: "Fixture menu", priceObservedAt: OBSERVED_ON } : {}),
    filterHints: {
      searchText: `${name.toLowerCase()} westminster`,
      amenities: { food: false, cocktails: false, beerGarden: garden, nonAlcoholic: false },
      beerGardenSource: [garden, "OpenStreetMap", "2026-10-29"],
      curation: { nearWater: false, hasStory: false },
      canonical: false,
    },
  };
}

const ROWS: SlimVenue[] = [
  fixturePub(CHEAP.id, CHEAP.name, 0.004, 3.2, true),
  fixturePub(UNPRICED.id, UNPRICED.name, 0.0002, null),
  fixturePub("venue-nearest-fixture-middle", "Fixture Middle Pub", 0.003, 5.6),
  fixturePub("venue-nearest-fixture-dear", "Fixture Dear Pub", 0.001, 7),
];

async function prepare(page: Page, width: number, options: {
  savedIds?: string[];
  fixtureIndex?: boolean;
  location?: { latitude: number; longitude: number };
  rows?: SlimVenue[];
  savedCocktails?: boolean;
} = {}) {
  const rows = options.rows ?? ROWS;
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width, height: width < 1024 ? 844 : 900 });
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation(options.location ?? HERE);
  await page.addInitScript(({ savedIds, savesKey, savedCocktails }) => {
    // Each test owns an empty browser context. Existing device data is not used.
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
    localStorage.setItem("pubmax-tour-v1-done", "1");
    localStorage.setItem("pubmax_onboarding_dismissed", "1");
    sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    localStorage.setItem("pubmax:map-first-visit-arrival:v1", "dismissed");
    localStorage.setItem("pubmax-theme", "light");
    if (savedCocktails) localStorage.setItem("pubmaxx.night-profile-drink.v1:device", JSON.stringify({
      cityId: "london", zeroProof: false, drinkCategory: "cocktail",
    }));
    localStorage.setItem(savesKey, JSON.stringify(savedIds.map((venueId) => ({
      venueId, listType: "Want to Visit", savedAt: "2026-10-29T12:00:00.000Z",
    }))));
  }, { savedIds: options.savedIds ?? [], savesKey: SAVES_KEY, savedCocktails: options.savedCocktails ?? false });

  await installDeterministicMapBasemap(page);
  await routeTubeStatus(page, "routine");
  await page.route("**/api/whats-on**", (route) => route.fulfill({
    json: { rows: [], servedAt: new Date().toISOString() },
  }));
  if (options.fixtureIndex === false) return errors;
  await page.route("**/data/price_updates/latest.json*", (route) => route.fulfill({ json: { updates: [] } }));

  // The filtered map answers "nearest", but the separate city pack ranks pints.
  const priced = rows.flatMap<CheapestPintRow>(pub => pub.cheapestPrice === null ? [] : [{
    id: pub.id, name: pub.name, area: pub.borough, at: [pub.lat, pub.lng],
    priceGbp: pub.cheapestPrice, on: OBSERVED_ON,
  }]).sort((a, b) => a.priceGbp - b.priceGbp);
  const pack: CheapestPintPack = { cityId: "london", cityName: "London", rows: priced, noPrices: !priced.length };
  await page.route("**/api/cheapest-pints/london/all", route => route.fulfill({ json: pack }));

  // Exercise the production index readers, SlimVenue conversion, Map filters
  // and the actual NearMeNow caller. Do not inject ranker output or React props.
  const core = JSON.parse(await readFile("public/data/venues_slim.core.json", "utf8")) as Record<string, unknown>;
  const manifest = JSON.parse(await readFile("public/data/venues_slim.manifest.json", "utf8")) as Record<string, unknown>;
  await page.route(/\/data\/venues_slim\.manifest\.json(?:\?.*)?$/, (route) => route.fulfill({
    json: {
      ...manifest,
      shards: [{ id: "nearest-pub-fixture", core: true, partition: "grid", url: "/data/venues_slim.core.json",
        count: rows.length, bbox: [-0.4, 51.3, 0.2, 51.8] }],
    },
  }));
  await page.route(/\/data\/venues_slim\.json(?:\?.*)?$/, (route) => route.fulfill({ json: { ...core, rows } }));
  await page.route(/\/data\/venues_slim\.(?!manifest\.)[^/?]+\.json(?:\?.*)?$/, (route) =>
    route.fulfill({ json: { ...core, rows } }));
  return errors;
}

function nearest(answer: Locator) {
  return answer.getByRole("region", { name: /^Nearest (listed pub|match on the map)$/ });
}

async function refreshBrowserPosition(page: Page) {
  // Chromium can reuse a previous fix for the product's allowed 60 seconds.
  // Refresh the browser's sensor cache before testing a changed position.
  return page.evaluate(() => new Promise<{ latitude: number; longitude: number }>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude }),
      (error) => reject(new Error(error.message)),
      { maximumAge: 0, timeout: 7_000 },
    );
  }));
}

async function openMap(page: Page, path = "/map") {
  const response = await page.goto(path);
  expect(response?.status()).toBe(200);
  await expectMapLoadingFrameReleased(page);
  const filters = await mobileMapShellControl(page, "filters");
  await expect(filters).toBeVisible();
}

async function openNearMeSheet(page: Page) {
  const control = await mobileMapShellControl(page, "nearMe");
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="near-me"]');
  await expect(async () => {
    if (!(await sheet.isVisible())) await control.tap();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  return sheet;
}

async function openMapAnswer(page: Page) {
  const sheet = await openNearMeSheet(page);
  await expect(nearest(sheet)).toBeVisible({ timeout: 30_000 });
  return sheet;
}

async function closeSheet(page: Page, sheet: Locator) {
  await sheet.getByRole("button", { name: /^Close / }).click();
  await expect(sheet).toBeHidden();
  await expect(await mobileMapShellControl(page, "nearMe")).toBeVisible();
}

async function openFilters(page: Page) {
  const control = await mobileMapShellControl(page, "filters");
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="filters"]');
  await expect(async () => {
    if (!(await sheet.isVisible())) await control.tap();
    await expect(sheet).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const refinements = sheet.locator(".mobileFilterDisclosure");
  if (await refinements.getAttribute("open") === null) await refinements.locator(":scope > summary").click();
  return sheet;
}

async function expectSeparateAnswers(answer: Locator) {
  await expect(nearest(answer)).toContainText(UNPRICED.name);
  await expect(nearest(answer)).toContainText("About 1 min");
  await expect(nearest(answer)).not.toContainText("£");
  const priced = answer.locator(".nmnList > li");
  await expect(priced).toHaveCount(3);
  await expect(priced.first()).toContainText(CHEAP.name);
  await expect(priced.first()).toContainText("£3.20");
  await expect(priced.filter({ hasText: UNPRICED.name })).toHaveCount(0);
}

for (const width of [390, 1440]) {
  test(`Near keeps the nearest pub separate from the cheapest pint at ${width}px`, async ({ page }, testInfo) => {
    testInfo.annotations.push({ type: "fixture", description: "Synthetic city index and location. Venue IDs resolve through the real venue endpoint." });
    const errors = await prepare(page, width);
    const response = await page.goto("/near?locate=1");
    expect(response?.status()).toBe(200);
    await expectStreamedPageSettled(page);
    const answer = page.getByRole("region", { name: "Find nearby cheap pints", exact: true });
    await expectSeparateAnswers(answer);
    await expect(nearest(answer).getByRole("button", { name: /View pub/ })).toBeInViewport();
    await page.screenshot({ path: testInfo.outputPath(`near-separate-answers-${width}.png`), fullPage: true });
    await nearest(answer).getByRole("button", { name: /View pub/ }).click();
    await expect(page).toHaveURL((url) => url.pathname === "/map" && url.searchParams.get("sel") === UNPRICED.id);
    await expect(page.getByRole("heading", { name: UNPRICED.name, exact: true })).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate((key) => sessionStorage.getItem(key), INTENT_KEY)).toBeNull();
    expect(errors).toEqual([]);
  });
}

test("phone Map supplies the nearer unpriced pub through its default filters and opens that exact venue", async ({ page }, testInfo) => {
  testInfo.annotations.push({ type: "fixture", description: "Real Map location control and default filter pipeline over four synthetic city-index rows." });
  const errors = await prepare(page, 390);
  await openMap(page);
  const answer = await openMapAnswer(page);
  await expectSeparateAnswers(answer);
  await expect(nearest(answer).getByRole("button", { name: /View pub/ })).toBeInViewport();
  await expect(answer.locator(".nmnAccept")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("map-default-nearest.png") });
  await nearest(answer).getByRole("button", { name: /View pub/ }).tap();
  await expect(page).toHaveURL((url) => url.pathname === "/map" && url.searchParams.get("sel") === UNPRICED.id);
  const detail = page.getByRole("dialog", { name: UNPRICED.name, exact: true });
  await expect(detail.getByRole("heading", { name: UNPRICED.name, exact: true })).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: testInfo.outputPath("map-selected-nearest.png") });
  await expect(answer).toBeHidden();
  expect(await page.evaluate((key) => sessionStorage.getItem(key), INTENT_KEY)).toBeNull();
  expect(errors).toEqual([]);
});

test("phone Map refreshes its nearest supplied pub after Saved only and feature filters change", async ({ page }, testInfo) => {
  testInfo.annotations.push({ type: "fixture", description: "Saved state and garden evidence are test fixtures. No account save or venue write occurs." });
  const errors = await prepare(page, 390, { savedIds: [CHEAP.id] });
  await openMap(page);
  let answer = await openMapAnswer(page);
  await expect(nearest(answer)).toContainText(UNPRICED.name);
  await closeSheet(page, answer);

  let filters = await openFilters(page);
  const savedOnly = filters.getByRole("checkbox", { name: "Show only venues you have saved", exact: true });
  await expect(savedOnly).not.toBeChecked();
  await savedOnly.check();
  await expect(savedOnly).toBeChecked();
  await closeSheet(page, filters);
  answer = await openMapAnswer(page);
  await expect(nearest(answer)).toContainText(CHEAP.name);
  await expect(nearest(answer)).not.toContainText(UNPRICED.name);
  await expect(answer.locator(".nmnList > li")).toHaveCount(1);
  await expect(answer.locator(".nmnList > li")).toContainText(CHEAP.name);
  await page.screenshot({ path: testInfo.outputPath("map-saved-only-nearest.png") });
  await closeSheet(page, answer);

  filters = await openFilters(page);
  await filters.getByRole("checkbox", { name: "Show only venues you have saved", exact: true }).uncheck();
  await closeSheet(page, filters);
  answer = await openMapAnswer(page);
  await expect(nearest(answer)).toContainText(UNPRICED.name);
  await closeSheet(page, answer);

  filters = await openFilters(page);
  const garden = filters.getByRole("button", { name: "Beer garden", exact: true });
  await expect(garden).toHaveAttribute("aria-pressed", "false");
  await garden.click();
  await expect(garden).toHaveAttribute("aria-pressed", "true");
  await closeSheet(page, filters);
  answer = await openMapAnswer(page);
  await expect(nearest(answer)).toContainText(CHEAP.name);
  await expect(nearest(answer)).not.toContainText(UNPRICED.name);
  await expect(answer.locator(".nmnList > li")).toHaveCount(1);
  await expect(answer.locator(".nmnList > li")).toContainText(CHEAP.name);
  // A garden is known only for loaded pubs, so the answer claims no more than those.
  await expect(answer.getByText("We've only checked pubs loaded on the map.")).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("map-garden-nearest.png") });
  await closeSheet(page, answer);

  filters = await openFilters(page);
  await filters.getByRole("button", { name: "Darts", exact: true }).click();
  await closeSheet(page, filters);
  answer = await openNearMeSheet(page);
  await expect(answer.getByText("No recent pint prices near you match your filters.")).toBeVisible();
  await expect(nearest(answer)).toHaveCount(0);
  await answer.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expectSeparateAnswers(answer);
  // The pressed button left the page, so focus stays in the sheet and the new headline is announced.
  await expect(answer.locator(".nmn")).toBeFocused();
  await expect(answer.locator('.nmn > [role="status"]')).toHaveText(await answer.locator(".nmnHeadline").last().innerText());
  await page.screenshot({ path: testInfo.outputPath("map-cleared-nearest.png") });
  expect(errors).toEqual([]);
});

test("phone Map includes the known unpriced pub from the committed London index under default filters", async ({ page }, testInfo) => {
  testInfo.annotations.push({ type: "data", description: "Committed London packs and venue endpoint. Only the location, basemap and unrelated feeds are controlled." });
  const payload = JSON.parse(await readFile("public/data/venues_slim.json", "utf8")) as SlimVenue[] | { rows: SlimVenue[] };
  const rows = Array.isArray(payload) ? payload : payload.rows;
  const venue = rows.find((row) => row.id === UNPRICED.id);
  if (!venue) throw new Error("The committed London index must contain the shared unpriced-pub fixture");
  // This is a known public pub, selected at its own listed coordinates. The
  // fixture guard separately keeps it free of harvested and overlay prices.
  expect(venue.cheapestPrice).toBeNull();
  expect(venue.kind === undefined || venue.kind === "pub").toBe(true);
  const errors = await prepare(page, 390, {
    fixtureIndex: false,
    location: { latitude: venue.lat, longitude: venue.lng },
  });
  await openMap(page);
  const answer = await openMapAnswer(page);
  await expect(nearest(answer)).toContainText(UNPRICED.name);
  await expect(nearest(answer)).toContainText("right here");
  // No price is recorded here, so the card wears the area estimate its pin wears.
  await expect(nearest(answer)).toContainText(/£\d+\.\d{2}/);
  await expect(answer.locator(".nmnList > li").first()).toContainText("£");
  await page.screenshot({ path: testInfo.outputPath("map-committed-index-nearest.png") });
  await nearest(answer).getByRole("button", { name: /View pub/ }).tap();
  await expect(page).toHaveURL((url) => url.pathname === "/map" && url.searchParams.get("sel") === UNPRICED.id);
  await expect(page.getByRole("dialog", { name: UNPRICED.name, exact: true })
    .getByRole("heading", { name: UNPRICED.name, exact: true })).toBeVisible({ timeout: 30_000 });
  // The estimate is a pint price, so the card shows no price while wine is the drink in view.
  await openMap(page, "/map?drink=wine");
  const wineAnswer = await openMapAnswer(page);
  await expect(nearest(wineAnswer)).toContainText(UNPRICED.name);
  await expect(nearest(wineAnswer)).not.toContainText("£");
  expect(errors).toEqual([]);
});

test("nearest boundary: an area answer can return to the reader's location", async ({ page }, testInfo) => {
  const errors = await prepare(page, 390, { fixtureIndex: false });
  await page.goto("/near");
  const answer = page.getByRole("region", { name: "Find nearby cheap pints", exact: true });
  await expect(answer.getByRole("button", { name: "Find my pint", exact: true })).toBeVisible();
  await expect(nearest(answer)).toHaveCount(0);
  await answer.getByRole("button", { name: "Soho", exact: true }).click();
  await expect(answer).toContainText("Cheapest listed around Soho");
  await expect(nearest(answer)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("near-picked-area.png"), fullPage: true });
  await answer.getByRole("button", { name: "Try my location again", exact: true }).click({ timeout: 15_000 });
  await expect(nearest(answer)).toBeVisible();
  expect(errors).toEqual([]);
});

test("nearest boundary: changed location, denial and recovery keep the answer honest", async ({ page }, testInfo) => {
  const errors = await prepare(page, 390);
  await page.goto("/near?locate=1");
  const answer = page.getByRole("region", { name: "Find nearby cheap pints", exact: true });
  await expectSeparateAnswers(answer);

  // At the middle pub's own point, it must replace the old nearest answer.
  await page.context().setGeolocation({ latitude: HERE.latitude + 0.003, longitude: HERE.longitude });
  expect(await refreshBrowserPosition(page)).toEqual({ latitude: HERE.latitude + 0.003, longitude: HERE.longitude });
  await answer.getByRole("button", { name: "Update location", exact: true }).click();
  await expect(nearest(answer)).toContainText("Fixture Middle Pub");
  await expect(nearest(answer)).toContainText("right here");

  // Deny through Chromium's permission system, without replacing the product.
  const cdp = await page.context().newCDPSession(page);
  const { targetInfo } = await cdp.send("Target.getTargetInfo");
  await cdp.send("Browser.setPermission", {
    permission: { name: "geolocation" }, setting: "denied", origin: new URL(page.url()).origin,
    browserContextId: targetInfo.browserContextId,
  });
  expect(await page.evaluate(async () => (await navigator.permissions.query({ name: "geolocation" })).state)).toBe("denied");
  await answer.getByRole("button", { name: "Update location", exact: true }).click();
  await expect(answer.getByRole("button", { name: "Try my location again", exact: true })).toBeVisible();
  await expect(nearest(answer)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("near-denied-location.png"), fullPage: true });

  await cdp.send("Browser.setPermission", {
    permission: { name: "geolocation" }, setting: "granted", origin: new URL(page.url()).origin,
    browserContextId: targetInfo.browserContextId,
  });
  expect(await page.evaluate(async () => (await navigator.permissions.query({ name: "geolocation" })).state)).toBe("granted");
  await page.context().setGeolocation(HERE);
  expect(await refreshBrowserPosition(page)).toEqual(HERE);
  await answer.getByRole("button", { name: "Try my location again", exact: true }).click({ timeout: 15_000 });
  await expectSeparateAnswers(answer);
  await page.screenshot({ path: testInfo.outputPath("near-location-recovered.png"), fullPage: true });
  await cdp.detach();
  expect(errors).toEqual([]);
});

test("nearest boundary: an unavailable browser position uses an area without claiming a nearest pub", async ({ page }, testInfo) => {
  const errors = await prepare(page, 390);
  await page.context().setGeolocation(null);
  await page.goto("/near?locate=1");
  const answer = page.getByRole("region", { name: "Find nearby cheap pints", exact: true });
  await expect(answer.getByRole("button", { name: "Try my location again", exact: true })).toBeVisible();
  await expect(nearest(answer)).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("near-location-unavailable.png"), fullPage: true });
  expect(errors).toEqual([]);
});

test("nearest boundary: an all-unpriced list still names a pub without inventing a price", async ({ page }, testInfo) => {
  const errors = await prepare(page, 390, { rows: [ROWS[1]!] });
  await page.goto("/near?locate=1");
  const answer = page.getByRole("region", { name: "Find nearby cheap pints", exact: true });
  await expect(nearest(answer)).toContainText(UNPRICED.name);
  await expect(nearest(answer)).not.toContainText("£");
  await expect(answer.locator(".nmnList > li")).toHaveCount(0);
  await expect(answer).toContainText("We don't have priced pubs right where you are yet.");
  await expect(nearest(answer).getByRole("link", { name: "OpenStreetMap contributors" }))
    .toHaveAttribute("href", "https://www.openstreetmap.org/copyright");
  await page.screenshot({ path: testInfo.outputPath("near-all-unpriced.png"), fullPage: true });
  expect(errors).toEqual([]);
});

test("nearest boundary: closer cafes and members-only pubs cannot beat a public pub", async ({ page }, testInfo) => {
  // The public-pub requirement rejects these two closer doors. Coordinates
  // place the unpriced public pub 22 metres away and the others at zero.
  const errors = await prepare(page, 390, { rows: [
    ...ROWS,
    { ...fixturePub("fixture-cafe", "Fixture Cafe", 0, 1), kind: "cafe" },
    fixturePub("fixture-private", "Fixture Members Only Bar", 0, 1),
  ] });
  await page.goto("/near?locate=1");
  const answer = page.getByRole("region", { name: "Find nearby cheap pints", exact: true });
  await expectSeparateAnswers(answer);
  await expect(answer).not.toContainText("Fixture Cafe");
  await expect(answer).not.toContainText("Fixture Members Only Bar");
  await page.screenshot({ path: testInfo.outputPath("near-public-pub-only.png"), fullPage: true });
  expect(errors).toEqual([]);
});

test("nearest boundary: namesake pubs are told apart on a narrow dark screen", async ({ page }) => {
  const errors = await prepare(page, 320, { rows: [
    { ...ROWS[0]!, name: "The Example", filterHints: { ...ROWS[0]!.filterHints!, searchText: "the example 20 far street westminster" } },
    { ...ROWS[1]!, name: "The Example", filterHints: { ...ROWS[1]!.filterHints!, searchText: "the example 1 near street westminster" } },
    ...ROWS.slice(2),
  ] });
  await page.addInitScript(() => localStorage.setItem("pubmax-theme", "dark"));
  await page.goto("/near?locate=1");
  const answer = page.getByRole("region", { name: "Find nearby cheap pints", exact: true });
  await expect(nearest(answer)).toContainText("The Example (1 near street)");
  await expect(answer.locator(".nmnList > li").first()).toContainText("The Example");
  await expect(answer.locator(".nmnList > li").first()).toContainText("£3.20");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  expect(errors).toEqual([]);
});

const CAMDEN = { latitude: 51.539, longitude: -0.1426 };
const REFRESH_ROWS = [
  fixturePub("start-dear", "Start Dear Pub", 0, 7),
  fixturePub("start-cheap", "Start Cheap Pub", 0.001, 4),
  // Three Camden pubs pass the £5 cap, so the answer stays walkable before and after the cap goes.
  ...[0, 0.001, 0.002, 0.003].map((offset, index) => ({
    ...fixturePub(`camden-${index}`, ["Camden Doorstep", "Camden Cheap", "Camden Middle", "Camden Far"][index]!, 0, [7, 4.5, 4.8, 4.9][index]!),
    lat: CAMDEN.latitude + offset, lng: CAMDEN.longitude, borough: "Camden",
  })),
];

async function openCappedRefreshAnswer(page: Page) {
  const errors = await prepare(page, 390, { rows: REFRESH_ROWS, savedCocktails: true });
  await openMap(page);
  const filters = await openFilters(page);
  const cap = filters.getByRole("button", { name: "£5.00", exact: true });
  await cap.click();
  await expect(cap).toHaveAttribute("aria-pressed", "true");
  await closeSheet(page, filters);
  const answer = await openMapAnswer(page);
  await expect(nearest(answer)).toContainText("Start Cheap Pub");
  return { answer, errors };
}

test("mounted Map answer keeps the updated location when a saved drink removes the price cap", async ({ page }, testInfo) => {
  const { answer, errors } = await openCappedRefreshAnswer(page);
  await page.context().setGeolocation({ ...CAMDEN, accuracy: 10 });
  await answer.getByRole("button", { name: "Update location", exact: true }).click();
  await expect(nearest(answer)).toContainText("Camden Cheap");
  // An unrelated map render must keep the accepted location. Denying further
  // reads makes an unwanted location request during filter refresh visible.
  const cdp = await page.context().newCDPSession(page);
  const { targetInfo } = await cdp.send("Target.getTargetInfo");
  await cdp.send("Browser.setPermission", {
    permission: { name: "geolocation" }, setting: "denied", origin: new URL(page.url()).origin,
    browserContextId: targetInfo.browserContextId,
  });
  await page.setViewportSize({ width: 400, height: 844 });
  await expect(nearest(answer)).toContainText("Camden Cheap");
  await answer.getByRole("button", { name: "Show Cocktails on the map", exact: true }).click();
  await expect(nearest(answer)).toContainText("Camden Doorstep");
  await expect(nearest(answer)).toContainText("right here");
  await expect(answer.locator(".nmnList")).toContainText("Camden Doorstep");
  await expect(answer.locator(".nmnList")).not.toContainText("Start Cheap Pub");
  await page.screenshot({ path: testInfo.outputPath("map-refresh-current-location.png") });
  await cdp.detach();
  expect(errors).toEqual([]);
});

for (const area of ["patch", "borough", "denied", "unavailable"] as const) {
  test(`mounted Map ${area} answer keeps its area when a saved drink changes the pub list`, async ({ page }, testInfo) => {
    const { answer, errors } = await openCappedRefreshAnswer(page);
    // Chromium supplies a real refusal or unavailable fix to the running app.
    const cdp = await page.context().newCDPSession(page);
    if (area === "unavailable") {
      await page.context().setGeolocation(null);
      // Chromium does not always report a missing fix on the map page, so answer "unavailable" at once.
      await page.evaluate(() => {
        navigator.geolocation.getCurrentPosition = (_success, error) => {
          queueMicrotask(() => error?.({
            code: 2, message: "Position unavailable", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3,
          }));
        };
      });
    }
    else {
      const { targetInfo } = await cdp.send("Target.getTargetInfo");
      await cdp.send("Browser.setPermission", {
        permission: { name: "geolocation" }, setting: "denied", origin: new URL(page.url()).origin,
        browserContextId: targetInfo.browserContextId,
      });
    }
    await answer.getByRole("button", { name: "Update location", exact: true }).click();
    await expect(answer.getByRole("button", { name: "Try my location again", exact: true })).toBeVisible();
    if (area === "patch" || area === "borough") {
      await answer.getByRole("button", { name: "Change area", exact: true }).click();
      if (area === "borough") await answer.getByRole("button", { name: "More areas" }).click();
      const choices = answer.getByRole("list", { name: area === "patch" ? "Pick an area" : "All London boroughs", exact: true });
      await choices.getByRole("button", { name: /^Camden/ }).click();
    }
    await expect(nearest(answer)).toHaveCount(0);
    const heading = await answer.locator(".nmnHeadline").innerText();
    const reason = await answer.locator(".nmnSub").allTextContents();
    if (area === "patch" || area === "borough") expect(heading).toContain("Camden");
    // The cap hides Camden Doorstep, and a short filtered list is not thin coverage.
    await expect(answer.locator(".nmnList")).not.toContainText("Camden Doorstep");
    await expect(answer).not.toContainText("logged");
    await answer.getByRole("button", { name: "Show Cocktails on the map", exact: true }).click();
    await expect(answer.locator(".nmnHeadline")).toHaveText(heading);
    await expect(answer.locator(".nmnSub")).toHaveText(reason);
    await expect(nearest(answer)).toHaveCount(0);
    await expect(answer.locator(".nmnList")).toContainText(area === "patch" || area === "borough" ? "Camden Doorstep" : "Start Dear Pub");
    if (area !== "patch") await expect(answer.locator(".nmnList .nmnCardWalk")).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath(`map-refresh-${area}-area.png`) });
    await cdp.detach();
    expect(errors).toEqual([]);
  });
}
