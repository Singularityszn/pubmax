import { expect, test, type Page } from "@playwright/test";

import { installAuthDoubles, seedSignedIn } from "./helpers/authDoubles";

// The canonical Tonight grouping, split out of tonight-trusted-ui.spec.ts. It
// used to need PUBMAX_TONIGHT_GROUPING=1 and its own Playwright project; that
// flag is retired and the canonical model is the only model, so this runs in
// the default suite over the shipped server.

// Deterministic spine: a two-venue deal family (collapses to one card), plus a
// music and a quiz row — enough to show grouping, the secondary lanes, and an
// acceptable Venue, without depending on live upstream data.
// The venue ids are REAL ids out of public/data/venues_slim.json, not readable
// stand-ins: the Keep control renders only for a venue the map can open
// (tonightAcceptedVenueId over loadMapSelectableVenueIds), so a made-up id
// silently removes the very control these tests are about. The place names
// stay invented, because they come from the mocked row alone.
const TEST_TONIGHT_START = Date.now() + 60 * 60 * 1000;
// A row's own check must fall within the day for Tonight to show it
// (isTonightCheckedRow in lib/tonightOutListings.ts).
const TEST_ROW_OBSERVED_AT = new Date(Date.now() - 60_000).toISOString();
const ROWS = [
  { id: "d1", venueId: "venue-xjf3n0", placeName: "The Deal Arms A", kind: "deal", startsAt: new Date(TEST_TONIGHT_START).toISOString(), title: "Curry Club", source: { label: "Chain Co", url: "https://chain.example/deal" }, observedAt: TEST_ROW_OBSERVED_AT, confidence: "listed" },
  { id: "d2", venueId: "venue-1f5ygjb", placeName: "The Deal Arms B", kind: "deal", startsAt: new Date(TEST_TONIGHT_START).toISOString(), title: "Curry Club", source: { label: "Chain Co", url: "https://chain.example/deal" }, observedAt: TEST_ROW_OBSERVED_AT, confidence: "listed" },
  { id: "m1", venueId: "venue-3h52h", placeName: "The Blue Note", kind: "music", startsAt: new Date(TEST_TONIGHT_START + 60 * 60 * 1000).toISOString(), title: "Live Jazz", source: { label: "Listings", url: "https://listings.example/jazz" }, observedAt: TEST_ROW_OBSERVED_AT, confidence: "listed" },
  { id: "q1", venueId: "venue-lrz4u2", placeName: "The Sharp Wit", kind: "quiz", startsAt: new Date(TEST_TONIGHT_START - 30 * 60 * 1000).toISOString(), title: "Pub Quiz", source: { label: "Listings", url: "https://listings.example/quiz" }, observedAt: TEST_ROW_OBSERVED_AT, confidence: "listed" },
];

type WhatsOnBody = {
  rows?: typeof ROWS;
  sourceFreshnessKind?: string;
  sourceObservedAt?: string | null;
};

async function mockWhatsOn(page: Page, body: WhatsOnBody = {}) {
  await page.route("**/api/out?**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        status: "ready",
        events: [],
        openPlans: [],
        attribution: [],
        observedAt: {},
        providers: [],
      }),
    }),
  );
  await page.route("**/api/whats-on**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        rows: body.rows ?? ROWS,
        servedAt: new Date().toISOString(),
        sourceObservedAt: body.sourceObservedAt ?? "2026-07-20T12:00:00.000Z",
        sourceFreshnessKind: body.sourceFreshnessKind ?? "provider-observed",
        localityBasis: "london-default",
        asOf: body.sourceObservedAt ?? "2026-07-20T12:00:00.000Z",
      }),
    }),
  );
}

async function openTonight(page: Page, viewport = { width: 390, height: 844 }) {
  await page.setViewportSize(viewport);
  await page.addInitScript(() => window.localStorage.setItem("pubmax-tour-v1-done", "1"));
  await installAuthDoubles(page);
  await seedSignedIn(page, "A");
  const response = await page.goto("/tonight");
  expect(response?.status()).toBe(200);
  await expect(page.getByTestId("tonight-list")).toBeVisible();
}

test.describe("Tonight trusted UI (canonical grouping)", () => {

  test("accepting a Tonight Venue arrives at the map as src=tonight", async ({ page }) => {
    await mockWhatsOn(page);
    await openTonight(page);
    const accept = page.getByRole("button", { name: /Keep .+ for tonight/i }).first();
    await expect(accept).toBeVisible();
    await accept.click();
    await page.waitForURL(/\/map\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get("accept")).toBe("1");
    expect(url.searchParams.get("src")).toBe("tonight");
    expect(url.searchParams.get("sel")).toMatch(/^venue-/);
  });

  test("a grouped alternate keeps Tonight provenance", async ({ page }) => {
    await mockWhatsOn(page);
    await openTonight(page);
    await page.locator("summary", { hasText: "Same deal at 2 pubs" }).click();
    const keepAlternate = page.getByRole("button", {
      name: "Keep The Deal Arms B for tonight",
    });
    await expect(keepAlternate).toBeVisible();
    await keepAlternate.click();
    await expect(page).toHaveURL(/\/map\?[^#]*sel=venue-1f5ygjb[^#]*&accept=1&src=tonight/);
  });
});
