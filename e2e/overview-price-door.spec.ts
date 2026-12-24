import { openVenueSecondaryActions } from "./helpers/venueActions";
import { expect, test, type Page } from "./helpers/routeTeardown";

import {
  COMMUNITY_SHEET_FIXTURE_MAP_PATH as DROP_ONLY_PATH,
  COMMUNITY_SHEET_FIXTURE_VENUE_ID as DROP_ONLY,
  COMMUNITY_SHEET_FIXTURE_VENUE_NAME as DROP_ONLY_NAME,
} from "./helpers/communitySheetFixture";
import { installAuthDoubles } from "./helpers/authDoubles";
import { expectLayoutSettled } from "./helpers/layoutSettled";
import { MAP_LENS_DRINK_CATEGORIES, type DrinkCategory } from "@/lib/drinks";
import { drinkLensUnknownSentence } from "@/lib/mapExperienceLens";
import { PRICE_PENDING_LINE } from "@/lib/venuePriceLane";
import { installDeterministicMapBasemap } from "./helpers/mapNetworkFixtures";
import { mobileMapShellControl } from "./helpers/mobileMapShell";
import { expectHydrated } from "./helpers/streamedPage";
import { storeThemeChoice } from "./helpers/themeClock";
import { openVenueSheet } from "./helpers/venueSheet";

test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  viewport: { width: 390, height: 844 },
  serviceWorkers: "block",
});

// The curated open pub with no published price. Each test serves its drops, or none.
const UNPRICED = DROP_ONLY;
const LISTED_ONLY = "venue-133bdp8";
const DAY_MS = 24 * 60 * 60 * 1000;
const priceProof = { tag: "@map-price-proof" };

type DropRow = Record<string, unknown>;

function row(overrides: DropRow = {}): DropRow {
  return {
    id: "e3f592df-0dc3-434e-a6a4-a154e5358bbc",
    venueId: DROP_ONLY,
    handle: "tester",
    drink: "Lager",
    priceGbp: 4.5,
    passedDownNote: "",
    era: "",
    provenance: "contributor",
    status: "visible",
    visibility: "public",
    createdAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
    pintPhotoUrl: null,
    venuePhotoUrl: null,
    venueName: DROP_ONLY_NAME,
    venueMapUrl: DROP_ONLY_PATH,
    ...overrides,
  };
}

const confirmation = {
  confirmationId: "conf-1",
  confirmedAt: new Date(Date.now() - DAY_MS).toISOString(),
  basis: "second_reporter",
  confirmingDropId: "drop-2",
};

const STATES: Record<string, { venueId: string; drops: DropRow[] }> = {
  none: { venueId: UNPRICED, drops: [] as DropRow[] },
  listed: { venueId: LISTED_ONLY, drops: [] as DropRow[] },
  "logged-once": { venueId: DROP_ONLY, drops: [row()] },
  // TWO DRINKERS, TWO PRICES (captain 7 Sept 2026). The pub Grok read on the
  // 08:37 deploy: it said "Logged once" over £4.50 and £4.70 and offered
  // "Still £4.70?". Its door now asks which of the two the reader paid.
  disputed: {
    venueId: DROP_ONLY,
    drops: [
      row({ priceGbp: 4.7 }),
      row({
        id: "drop-2",
        handle: "second_drinker",
        authorityKey: "account-second",
        priceGbp: 4.5,
        createdAt: new Date(Date.now() - 5 * DAY_MS).toISOString(),
      }),
    ],
  },
  confirmed: {
    venueId: DROP_ONLY,
    drops: [
      row({ confirmation, createdAt: new Date(Date.now() - 2 * DAY_MS).toISOString() }),
      row({
        id: "drop-2",
        handle: "second_drinker",
        authorityKey: "account-second",
        confirmation,
        createdAt: new Date(Date.now() - 3 * DAY_MS).toISOString(),
      }),
    ],
  },
} as const;

type StateName = keyof typeof STATES;

/** Every price action the battle test counted, none of which may be visible. */
const RETIRED = [
  /^Add a price at/i,
  /^Or leave a Pint Drop$/i,
  /^Log a regular beer price$/i,
  /^Log it$/,
];

async function serveDrops(page: Page, venueId: string, drops: DropRow[]): Promise<void> {
  await page.route("**/api/pint-drops**", async (route) => {
    const url = new URL(route.request().url());
    const forVenue = url.searchParams.get("venueId");
    const body = forVenue && forVenue !== venueId ? [] : drops;
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ drops: body }),
    });
  });
}

test.beforeEach(async ({ page }, testInfo) => {
  if (testInfo.tags.includes(priceProof.tag)) {
    await storeThemeChoice(page, "light");
    await installDeterministicMapBasemap(page);
    if (process.env.PUBMAX_MAP_PRICE_PROOF_SHA) {
      const response = await page.request.get("/api/version");
      await expect(response).toBeOK();
      expect((await response.json()).gitCommitSha).toBe(process.env.PUBMAX_MAP_PRICE_PROOF_SHA);
    }
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(() => {
    window.localStorage.setItem("pubmax-tour-v1-done", "1");
    window.localStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.sessionStorage.setItem("pubmax_onboarding_dismissed", "1");
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "denied");
  });
});

/**
 * Reselects a pub through search. A deep link starts the pub's drop read before
 * its row loads, and the read gives up after eight seconds, so a test that holds
 * the read opens the pub once first and holds only the read this reselect starts.
 */
async function selectThroughSearch(page: Page, name: string, venueId: string) {
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await sheet.getByRole("button", { name: /^Close (?:(?:pub|venue) detail|and return to the map)$/ }).click();
  await expect(sheet).toBeHidden();
  await (await mobileMapShellControl(page, "search")).click();
  const search = page.getByRole("combobox", { name: "Search pubs" });
  await expect(search).toBeVisible();
  await search.fill(name);
  const option = page.getByRole("listbox", { name: "Search suggestions" })
    .getByRole("option", { name: new RegExp(name) }).first();
  await expect(option).toBeVisible({ timeout: 30_000 });
  await option.click();
  await expect.poll(() => new URL(page.url()).searchParams.get("sel")).toBe(venueId);
  await expect(sheet.locator("[data-venue-hero-price]")).toBeVisible();
}

/** Opens the drop-only pub, then reopens it with its drop read held until the returned release runs. */
async function reopenDropOnlyWithHeldRead(page: Page): Promise<() => void> {
  let hold = false;
  let readStarted!: () => void;
  const startedRead = new Promise<void>((resolve) => { readStarted = resolve; });
  let releaseRead: () => void = () => {};
  const heldRead = new Promise<void>((resolve) => { releaseRead = resolve; });
  await page.route("**/api/pint-drops**", async (route) => {
    const held = hold && isDropRead(route.request().url(), DROP_ONLY);
    if (held) {
      readStarted();
      await heldRead;
    }
    await route.fulfill({ json: { drops: held ? [row({ priceGbp: 4.7 })] : [] } });
  });
  const firstRead = page.waitForResponse((response) => isDropRead(response.url(), DROP_ONLY));
  await page.goto(DROP_ONLY_PATH);
  await firstRead;
  await expect(page.locator('.mobileSheetPortal[data-sheet-kind="venue"] [data-venue-hero-price]'))
    .toBeVisible({ timeout: 30_000 });
  await selectThroughSearch(page, "Sir Christopher Hatton", "venue-1vle947");
  hold = true;
  try {
    await selectThroughSearch(page, DROP_ONLY_NAME, DROP_ONLY);
    await startedRead;
    return releaseRead;
  } catch (error) {
    releaseRead();
    throw error;
  }
}

function isDropRead(href: string, venueId: string) {
  const url = new URL(href);
  return url.pathname === "/api/pint-drops" && url.searchParams.get("venueId") === venueId;
}

async function capturePrice(page: Page, venueId: string, venueName: string, file: string) {
  await expect(page).toHaveURL((url) => url.pathname === "/map" && url.searchParams.get("sel") === venueId);
  const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
  await expect(sheet.getByRole("heading", { name: venueName, exact: true })).toBeVisible();
  await expect(sheet.locator("[data-venue-hero-price]")).toBeVisible();
  const drawer = sheet.locator(".mobileSharedSheet");
  await expectLayoutSettled(drawer);
  await drawer.screenshot({ path: test.info().outputPath(file), animations: "disabled" });
}

test("keeps the price neutral until the selected pub's drops answer", priceProof, async ({ page }) => {
  let releaseRead: () => void = () => {};
  try {
    releaseRead = await reopenDropOnlyWithHeldRead(page);
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    const peek = sheet.locator("[data-venue-hero-price]");
    await expect(peek).toContainText(PRICE_PENDING_LINE);
    await expect(peek).not.toContainText(/est\.|No price yet/);
    await expect(sheet.locator(".venueInspector")).not.toContainText(/est\. £/);
    await capturePrice(page, DROP_ONLY, DROP_ONLY_NAME, "price-pending.png");
    await expect(peek).toContainText(PRICE_PENDING_LINE);
    releaseRead();
    // One unconfirmed report stands below the pub's estimate and never takes its place (#5375).
    await expect(sheet.locator(".venueInspector")).toContainText("A drinker logged £4.70.", { timeout: 20_000 });
    await expect(peek).not.toContainText(PRICE_PENDING_LINE);
    await expect(peek).toContainText(/£\d+\.\d{2}/);
    await expect(peek).not.toContainText("£4.70");
    await capturePrice(page, DROP_ONLY, DROP_ONLY_NAME, "price-settled.png");
  } finally {
    releaseRead();
  }
});

test("a pending pub read never claims an empty drinker price record in Overview", async ({ page }) => {
  let releaseRead: () => void = () => {};
  await page.route("**/api/price-submit**", (route) => route.fulfill({ json: { prices: [], signals: [] } }));
  try {
    releaseRead = await reopenDropOnlyWithHeldRead(page);
    const sheet = await openVenueSheet(page);
    const inspector = sheet.locator(".venueInspector");
    await sheet.getByText("Price details", { exact: true }).click();
    const pending = inspector.getByRole("tabpanel", { name: "Overview" }).getByRole("status").filter({ hasText: PRICE_PENDING_LINE });
    await expect(pending).toBeVisible();
    await pending.scrollIntoViewIfNeeded();
    const prematureAbsence = await inspector.getByText("No beer price logged by a drinker here yet.", { exact: true }).isVisible();
    releaseRead();
    await expect(inspector).toContainText("£4.70");
    await expect(inspector.getByText("No beer price logged by a drinker here yet.", { exact: true })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("overview-observed-record.png") });
    expect(prematureAbsence, "An unfinished Pint Drop read cannot establish that no drinker logged a price").toBe(false);
  } finally {
    releaseRead();
  }
});

test("a failed pub price read ends checking and names the unavailable read", priceProof, async ({ page }) => {
  await page.route("**/api/price-submit**", (route) => route.fulfill({ json: { prices: [], signals: [] } }));
  await page.route("**/api/pint-drops**", (route) =>
    isDropRead(route.request().url(), UNPRICED)
      ? route.fulfill({ status: 503, json: { error: "Fixture unavailable" } })
      : route.fulfill({ json: { drops: [] } }));
  const read = page.waitForResponse((response) => isDropRead(response.url(), UNPRICED));
  await page.goto(`/map?sel=${UNPRICED}`);
  expect((await read).status()).toBe(503);
  const sheet = await openVenueSheet(page);
  await expect(sheet.locator(".venueInspector")).toContainText("could not read", { timeout: 20_000 });
  await expect(sheet.locator(".venueInspector")).not.toContainText(PRICE_PENDING_LINE);
  await expect(sheet.locator("[data-venue-hero-price]")).not.toContainText(PRICE_PENDING_LINE);
  await expect(sheet.locator("[data-venue-hero-price]")).toContainText("could not read");
  await expect(sheet.locator(".mobileVenuePeekDrop")).toHaveCount(0);
  await expect(sheet.locator("[data-venue-hero-price]")).not.toContainText(/No price yet|Be the first/);
  await capturePrice(page, UNPRICED, DROP_ONLY_NAME, "price-read-unavailable.png");
});

const refreshViews = [
  ...MAP_LENS_DRINK_CATEGORIES.map((category) => ({ category, query: `drink=${category}` })),
  ...(["soft-drink", "alcohol-free"] as const).map((category) => ({
    category,
    query: "experience=no-alcohol",
  })),
  { category: "beer", query: "", failRefresh: true } as const,
];

for (const view of refreshViews) {
  test(`${view.query || "default pint view, unavailable refresh"} (${view.category}): keeps the observed price while reopening a pub`, async ({ page }) => {
    const price = {
      venueId: DROP_ONLY,
      drinkCategory: view.category,
      priceGbp: 2.5,
      submittedAt: Date.now(),
      corroborations: 2,
      source: "community",
    };
    await page.route("**/api/price-submit**", (route) => {
      const venueId = new URL(route.request().url()).searchParams.get("venueId");
      return route.fulfill({ json: { prices: venueId && venueId !== DROP_ONLY ? [] : [price], signals: [] } });
    });
    let holdRefresh = false;
    let releaseRead!: () => void;
    let readStarted!: () => void;
    const heldRead = new Promise<void>((resolve) => { releaseRead = resolve; });
    const startedRead = new Promise<void>((resolve) => { readStarted = resolve; });
    await page.route("**/api/pint-drops**", async (route) => {
      const selected = isDropRead(route.request().url(), DROP_ONLY);
      if (holdRefresh && selected) {
        readStarted();
        await heldRead;
        if ("failRefresh" in view && view.failRefresh) {
          await route.fulfill({ status: 503, json: { error: "Fixture unavailable" } });
          return;
        }
      }
      await route.fulfill({ json: { drops: selected && view.category === "beer" ? [row({ priceGbp: 2.5 })] : [] } });
    });
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    const peek = sheet.locator("[data-venue-hero-price]");
    const selectPub = async (name: string, venueId: string) => {
      await sheet.getByRole("button", { name: /^(Close pub detail|Close and return to the map)$/ }).click();
      await expect(sheet).toBeHidden();
      await (await mobileMapShellControl(page, "search")).click();
      const search = page.getByRole("combobox", { name: "Search pubs", exact: true });
      await search.fill(name);
      const option = page.getByRole("listbox", { name: "Search suggestions" })
        .getByRole("group", { name: "Venues", exact: true })
        .getByRole("option", { name: new RegExp(name) }).first();
      await expect(option).toBeVisible({ timeout: 20_000 });
      await option.click();
      await expect(page).toHaveURL((url) => url.searchParams.get("sel") === venueId);
      await expect(sheet).toBeVisible();
    };
    try {
      await page.goto(`/map?${view.query}&sel=${DROP_ONLY}`);
      await expect(peek).toContainText("£2.50", { timeout: 30_000 });
      await selectPub("The French House", "venue-1kpe609");
      holdRefresh = true;
      await selectPub(DROP_ONLY_NAME, DROP_ONLY);
      await startedRead;
      await expect(peek).toContainText("£2.50");
      await expect(peek).not.toContainText(PRICE_PENDING_LINE);
      const settledRead = page.waitForResponse((response) => isDropRead(response.url(), DROP_ONLY));
      releaseRead();
      await settledRead;
      await expect(peek).toContainText("£2.50");
      await expect(peek).not.toContainText(PRICE_PENDING_LINE);
    } finally {
      releaseRead();
    }
  });
}

test("an absent drink lane names the known pint price as beer, and a read does not change it", async ({ page }) => {
  // A price harvest can list a wine here, so the test takes the wine out of what the map reads.
  await page.route("**/data/london-nonbeer-listed.json**", async (route) => {
    const response = await route.fetch();
    const pack = await response.json() as { prices: { wine: Record<string, unknown> } };
    delete pack.prices.wine[LISTED_ONLY];
    await route.fulfill({ response, json: pack });
  });
  await page.route("**/api/price-submit**", (route) => route.fulfill({ json: { prices: [], signals: [] } }));
  let releaseRead!: () => void;
  const heldRead = new Promise<void>((resolve) => { releaseRead = resolve; });
  await page.route("**/api/pint-drops**", async (route) => {
    await heldRead;
    await route.fulfill({ json: { drops: [row({ venueId: LISTED_ONLY, priceGbp: 4.7 })] } });
  });
  try {
    await page.goto(`/map?drink=wine&sel=${LISTED_ONLY}`);
    const peek = page.locator('.mobileSheetPortal[data-sheet-kind="venue"] [data-venue-hero-price]');
    // The one figure is the pub's own pint, under its drink's name, never a bare price that could pass for wine.
    const absentWine = new RegExp(`^${drinkLensUnknownSentence("wine", "ready")}\\s*Beer £\\d+\\.\\d{2}$`);
    await expect(peek).toHaveText(absentWine, { timeout: 30_000 });
    const duringRead = await peek.innerText();
    const answered = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/pint-drops" && url.searchParams.get("venueId") === LISTED_ONLY;
    });
    releaseRead();
    await answered;
    await expect(peek).toHaveText(absentWine);
    expect(await peek.innerText()).toBe(duringRead);
  } finally {
    releaseRead();
  }
});

test("city-wide confirmed pint stays visible while selected venue details load", async ({ page }) => {
  await installDeterministicMapBasemap(page);
  let detailRequested = false;
  let detailSettled = false;
  let releaseRead: () => void = () => {};
  const heldRead = new Promise<void>((resolve) => { releaseRead = resolve; });
  const confirmedDrops = STATES.confirmed.drops.map((drop) => ({ ...drop, priceGbp: 4.7 }));
  await page.route("**/api/pint-drops**", async (route) => {
    const venueId = new URL(route.request().url()).searchParams.get("venueId");
    if (venueId === DROP_ONLY) await heldRead;
    await route.fulfill({ json: { drops: !venueId || venueId === DROP_ONLY ? confirmedDrops : [] } });
  });
  await page.route(`**/api/venue/${DROP_ONLY}*`, async (route) => {
    detailRequested = true;
    await heldRead;
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    const payload = await response.json();
    await route.fulfill({ json: {
      ...payload,
      venue: {
        ...payload.venue, prices: [], cheapestPrice: null, cheapestPint: "", averagePrice: null,
        sourcedPrice: null, bundlePrices: {},
      },
    } });
    detailSettled = true;
  });
  try {
    const cityDrops = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/api/pint-drops" && !url.searchParams.has("venueId");
    });
    await page.goto("/map");
    await cityDrops;
    const searchButton = await mobileMapShellControl(page, "search");
    await expect(async () => {
      await searchButton.click();
      await expect(page.getByRole("combobox", { name: "Search pubs" })).toBeVisible({ timeout: 1_000 });
    }).toPass({ timeout: 20_000 });
    await page.getByRole("combobox", { name: "Search pubs" }).fill(DROP_ONLY_NAME);
    const option = page.getByRole("listbox", { name: "Search suggestions" })
      .getByRole("option", { name: new RegExp(DROP_ONLY_NAME) }).first();
    await expect(option).toBeVisible({ timeout: 30_000 });
    await option.click();
    await expect.poll(() => new URL(page.url()).searchParams.get("sel")).toBe(DROP_ONLY);
    await expect.poll(() => detailRequested).toBe(true);
    const peek = page.locator('.mobileSheetPortal[data-sheet-kind="venue"] [data-venue-hero-price]');
    await expect(peek).toBeVisible({ timeout: 30_000 });
    const confirmed = peek.locator(`[data-pint-trust="confirmed"][data-venue-id="${DROP_ONLY}"]`);
    await expect(confirmed).toBeVisible();
    await expect(confirmed).toHaveText("£4.70Pint");
    await expect(peek).not.toContainText(/Loading prices|No price yet|est\./);
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    const skeleton = sheet.locator(".venueSheetSkeleton");
    await expect(skeleton).toBeAttached();
    expect(detailSettled).toBe(false);
    releaseRead();
    await expect.poll(() => detailSettled).toBe(true);
    await expect(skeleton).toHaveCount(0);
    await expect(sheet.locator(".detailLoadNotice")).toHaveCount(0);
    await expect(confirmed).toBeVisible();
    await expect(confirmed).toHaveText("£4.70Pint");
    await expect(peek).not.toContainText(PRICE_PENDING_LINE);
  } finally {
    releaseRead();
  }
});

const RESELECTED_PRICE_CASES: Array<{
  name: string;
  query: string;
  category: DrinkCategory;
  shown: "category" | "pint" | "unknown";
}> = [
  ...MAP_LENS_DRINK_CATEGORIES.filter((category) => category !== "beer").map((category) => ({
    name: category, query: `drink=${category}`, category, shown: "category" as const,
  })),
  { name: "no-alcohol with alcohol-free", query: "experience=no-alcohol", category: "alcohol-free", shown: "category" },
  { name: "no-alcohol with soft drink", query: "experience=no-alcohol", category: "soft-drink", shown: "category" },
  { name: "missing wine", query: "drink=wine", category: "wine", shown: "unknown" },
  { name: "pint", query: "", category: "wine", shown: "pint" },
];

for (const fixture of RESELECTED_PRICE_CASES) {
  test(`reselected mobile summary preserves ${fixture.name} while pint prices refresh`, async ({ page }) => {
    await installDeterministicMapBasemap(page);
    let targetReads = 0;
    let releaseRead: () => void = () => {};
    const heldRead = new Promise<void>((resolve) => { releaseRead = resolve; });
    const submittedAt = Date.now() - DAY_MS;
    const prices = fixture.shown === "unknown" || fixture.shown === "pint" ? [] : [{
      venueId: DROP_ONLY, drinkCategory: fixture.category, priceGbp: 6,
      submittedAt, source: "community", corroborations: 2,
    }];
    await page.route("**/api/price-submit**", async (route) => {
      const params = new URL(route.request().url()).searchParams;
      if (params.get("scope") === "public-price-presence") {
        return route.fulfill({ json: { presence: Object.fromEntries(params.getAll("venueId").map((id) => [id, id === DROP_ONLY && prices.length ? "present" : "absent"])) } });
      }
      const venueId = params.get("venueId");
      await route.fulfill({ json: {
        prices: venueId && venueId !== DROP_ONLY ? [] : prices, signals: [], truncated: false,
      } });
    });
    await page.route(`**/api/venue/${DROP_ONLY}*`, async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      const payload = await response.json();
      await route.fulfill({ json: {
        ...payload,
        venue: {
          ...payload.venue, prices: [], cheapestPrice: null, cheapestPint: "", averagePrice: null,
          sourcedPrice: null, latestContributorPrice: null,
          bundlePrices: { estimate: {
            priceGbp: 6.5, computedAt: new Date(submittedAt).toISOString(),
            basis: "regional_baseline:camden", sampleSize: 8,
          } },
        },
      } });
    });
    await page.route("**/api/pint-drops**", async (route) => {
      const selected = isDropRead(route.request().url(), DROP_ONLY);
      if (selected) targetReads += 1;
      const renewed = selected && targetReads > 1;
      if (renewed) await heldRead;
      await route.fulfill({ json: { drops: renewed ? [row({ priceGbp: 4.7 })] : [] } });
    });
    const sheet = page.locator('.mobileSheetPortal[data-sheet-kind="venue"]');
    const peek = sheet.locator("[data-venue-hero-price]");
    const expectLensEvidence = async () => {
      await expect(peek).not.toContainText(PRICE_PENDING_LINE);
      if (fixture.shown === "category") {
        await expect(peek).toContainText("£6.00");
        await expect(peek.locator(".venueCompactPrice")).toHaveText("£6.00");
        await expect(peek).not.toContainText(/£6\.50|£4\.70/);
      } else {
        await expect(peek).toContainText(drinkLensUnknownSentence("wine", "ready"));
        await expect(peek).not.toContainText(/£6\.00|£6\.50|£4\.70/);
      }
    };
    try {
      const initialRead = page.waitForResponse((response) => isDropRead(response.url(), DROP_ONLY));
      await page.goto(`${DROP_ONLY_PATH}&${fixture.query}`);
      await initialRead;
      await expect(peek).toBeVisible({ timeout: 30_000 });
      if (fixture.shown === "pint") {
        await expect(peek).toContainText("£6.50");
      } else await expectLensEvidence();
      const otherRead = page.waitForResponse((response) => isDropRead(response.url(), "venue-1vle947"));
      await selectThroughSearch(page, "Sir Christopher Hatton", "venue-1vle947");
      await otherRead;
      await selectThroughSearch(page, DROP_ONLY_NAME, DROP_ONLY);
      await expect.poll(() => targetReads).toBe(2);
      if (fixture.shown === "pint") {
        await expect(peek).toContainText(PRICE_PENDING_LINE);
        await expect(peek).not.toContainText(/£6\.00|£6\.50|£4\.70/);
      } else await expectLensEvidence();
      const renewedRead = page.waitForResponse((response) => isDropRead(response.url(), DROP_ONLY));
      releaseRead();
      await renewedRead;
      if (fixture.shown === "pint") {
        // The estimate comes back as the price. The unconfirmed report stands below it (#5375).
        await expect(peek).toContainText("£6.50");
        await expect(peek).not.toContainText(PRICE_PENDING_LINE);
        await expect(peek).not.toContainText("£4.70");
        await expect(sheet.locator(".venueInspector")).toContainText("A drinker logged £4.70.");
      } else await expectLensEvidence();
    } finally {
      releaseRead();
      // Finish in-flight fixture reads before the context disposes their responses.
      await page.unrouteAll({ behavior: "wait" });
    }
  });
}

for (const state of Object.keys(STATES) as StateName[]) {
  test(`${state}: exactly one price door, the composer folded, nothing retired on screen`, async ({
    page,
  }) => {
    const fixture = STATES[state];
    const stub = await installAuthDoubles(page);
    await serveDrops(page, fixture.venueId, fixture.drops);
    await page.goto("/");
    await stub.signedInAs("A");

    await page.goto(`/map?sel=${fixture.venueId}`);
    const sheet = await openVenueSheet(page);
    await openVenueSecondaryActions(sheet);
    const door = sheet.getByRole("button", { name: "Log what you paid", exact: true });
    await expect(door).toHaveCount(1);
    await expect(door).toBeEnabled();
    await expect(sheet.locator("#venueFold-price")).not.toHaveAttribute("open", "");
    await expect(async () => {
      await door.scrollIntoViewIfNeeded();
      await expectLayoutSettled(door);
      const box = await door.boundingBox();
      expect(box?.height ?? 0, "the door is a thumb target").toBeGreaterThanOrEqual(44);
    }).toPass();

    // The composer is folded: no form, no Log it, no chips, until the door.
    await expect(sheet.locator(".venuePriceSubmit")).toHaveCount(0);
    for (const retired of RETIRED) {
      await expect(page.getByRole("button", { name: retired }), String(retired)).toHaveCount(0);
    }
    const toolbar = page.locator(".venueSheetStickyBar");
    await expect(toolbar.getByRole("button", { name: /Log what you paid/ })).toHaveCount(0);
    await expect(toolbar.locator(".venueSheetStickyPrimary")).toHaveCount(0);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`${viewport.width}px: two drinkers with two prices read as two prices, and neither leads`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const stub = await installAuthDoubles(page);
    await serveDrops(page, DROP_ONLY, STATES.disputed.drops);
    await page.goto("/");
    await stub.signedInAs("A");

    await page.goto(DROP_ONLY_PATH);
    const phone = viewport.width === 390;
    const inspector = phone
      ? (await openVenueSheet(page)).locator(".venueInspector")
      : page.locator(".venueInspector").first();
    await expect(inspector).toBeVisible({ timeout: 30_000 });
    if (phone) await inspector.getByText("Price details", { exact: true }).click();
    // Reports that disagree stand below the estimate and never take its place (#5375).
    const reports = inspector.locator('[data-pint-trust="disputed"]:not(.venueActionCard *):not([data-venue-hero-price] *)');
    await expect(reports).toContainText("Drinkers logged £4.50 and £4.70.", { timeout: 30_000 });
    await expect(reports).toContainText("Which did you pay?");
    for (const price of ["£4.50", "£4.70"]) {
      await expect(reports.getByRole("button", { name: `Confirm ${price} a pint at ${DROP_ONLY_NAME}`, exact: true })).toBeVisible();
    }
    await expect(reports).not.toContainText("Logged once");
    const hero = inspector.locator("[data-venue-hero-price]").first();
    await expect(hero).toContainText(/£\d+\.\d{2}/);
    await expect(hero).not.toContainText(/£4\.50|£4\.70|Logged once/);
    await expect(hero.locator('[data-pint-trust="disputed"]')).toHaveCount(0);
  });
}

test("the log door unfolds the composer in place and folds itself away", async ({ page }) => {
  const stub = await installAuthDoubles(page);
  await serveDrops(page, UNPRICED, []);
  await page.goto("/");
  await stub.signedInAs("A");

  await page.goto(`/map?sel=${UNPRICED}`);
  const sheet = await openVenueSheet(page);
  await openVenueSecondaryActions(sheet);
  const door = sheet.getByRole("button", { name: "Log what you paid", exact: true });
  await expect(door).toBeVisible({ timeout: 30_000 });

  const submit = sheet.locator(".dropComposer");
  await expect(async () => {
    await door.click();
    await expect(submit).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 20_000 });
  // The form's own focus effect runs a beat after mount (lib timer plus a
  // frame), and a loaded box can hold that beat for a while.
  await expect(sheet.getByLabel("What did it cost?")).toBeVisible({
    timeout: 15_000,
  });
  await expect(door).toHaveCount(0);
  // The form is now the one price action; the drink-prices invite stays folded.
  await expect(sheet.getByRole("button", { name: /^Log a regular beer price$/ })).toHaveCount(0);
  await expect(sheet.getByRole("button", { name: "Log it" })).toHaveCount(1);
});

test("the confirm door still lands on the Pint Drop composer with the figure seeded", async ({
  page,
}) => {
  const stub = await installAuthDoubles(page);
  await serveDrops(page, DROP_ONLY, [row()]);
  await page.goto("/");
  await stub.signedInAs("B");

  await page.goto(DROP_ONLY_PATH);
  const sheet = await openVenueSheet(page);
  await sheet.getByText("Price details", { exact: true }).click();
  const door = sheet.locator('[data-price-door="confirm"]');
  await expect(door).toBeVisible({ timeout: 30_000 });
  await expect(door).toHaveText("Still £4.50?");

  const priceStep = page.getByTestId("spill-price-step");
  await expectHydrated(door);
  await door.click();
  await expect(priceStep).toBeVisible();
  await expect(priceStep.locator("input").first()).toHaveValue("4.50");
});
