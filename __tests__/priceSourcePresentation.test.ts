// @vitest-environment jsdom
import { act, createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import DrinkMenu from "@/components/drinks/DrinkMenu";
import VenueOverviewTab from "@/components/map/inspector/VenueOverviewTab";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { Drink } from "@/lib/drinks";

import type { PricedVenue } from "@/lib/priceUpdates";
import type { Venue, VenuePrice } from "@/lib/venues";

vi.mock("@/components/visits/VisitReportPanel", () => ({
  default: () => createElement("div", { "data-testid": "visit-report-peek" }),
}));

const noop = () => {};
const OBSERVED = "2026-07-01T12:00:00.000Z";

function drink(
  source: string,
  sourceUrl?: string,
  observedAt = OBSERVED,
  // The caption is keyed on the DECLARED lane, so a fixture standing for a
  // sourced menu row says which lane it came out of rather than relying on
  // everything-that-is-not-the-dataset falling through to the snapshot words.
  lane?: Drink["provenance"]["lane"],
): Drink {
  return {
    id: `beer-${source}`,
    category: "beer",
    name: "Test Lager",
    priceGbp: 6.4,
    provenance: {
      source,
      sourceUrl,
      licence: "first-party",
      observedAt,
      ...(lane ? { lane } : {}),
    },
  };
}

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function price(pubUrl: string): VenuePrice {
  return {
    app_price_id: "price-1",
    pub_name: "The Test Arms",
    pint_name: "Test Lager",
    price_gbp: 6.4,
    price_text: "£6.40",
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.12,
    boroughs_visible: "",
    boroughs_raw_embedded_non_anomaly: "",
    boroughs_raw_embedded_site_anomaly: "",
    primary_borough: "",
    rank_visible_borough: "",
    estimated_average_price_text: "",
    pub_url: pubUrl,
    constructed_pub_url: "",
    borough_urls: "",
    phone_number: "",
    email: "",
    website: "",
    booking_link: "",
    image_url: "",
    description: "",
    comment: "",
    food: "",
    cocktails: "",
    beer_garden: "",
    live_sports: "",
    live_music: "",
    pub_quiz: "",
    darts: "",
    pool: "",
    happy_hour: "",
    karaoke: "",
    cool: "",
    source_datasets: "",
    source_row_count: 1,
    has_visible_borough_row: false,
    has_raw_embedded_map_row: false,
    has_individual_pub_page_row: false,
    is_clean_canonical_app_row: true,
    data_quality_notes: "",
  };
}

function venue(pubUrl: string): Venue {
  return {
    id: "venue-test",
    name: "The Test Arms",
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.12,
    primaryBorough: "Camden",
    visibleBoroughs: ["Camden"],
    prices: [price(pubUrl)],
    cheapestPrice: 6.4,
    cheapestPint: "Test Lager",
    averagePrice: 6.4,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false,
      cocktails: false,
      beerGarden: false,
      liveSports: false,
      liveMusic: false,
      pubQuiz: false,
      darts: false,
      pool: false,
      happyHour: false,
      karaoke: false,
      nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    kind: "pub",
  };
}

function communityPrices(venueId: string): CommunityPricesState {
  return {
    byVenueId: new Map([[venueId, []]]),
    signalsByVenueId: new Map(),
    freshestByVenueId: new Map(),
    noAlcoholIndexStatus: "idle",
    loadNoAlcoholIndex: noop,
    loadDrinkCategoryIndex: noop,
    drinkCategoryIndexStatus: new Map(),
    provisionalBaseVenueIds: new Set(),
    loadProvisionalBaseVenues: noop,
    loadVenue: noop,
    venuePriceStatus: new Map([[venueId, "ready"]]),
    submit: async () => ({
      ok: true,
      attribution: { status: "anonymous" },
      price: null,
      pintTrust: null,
      confirmationOutcome: null,
    }),
    submitVenueSignal: async () => ({ ok: true }),
    submitting: false,
    reportPrice: noop,
    reportedIds: new Set(),
  };
}

function renderOverview(
  pubUrl: string,
  sourcedPrice: PricedVenue["sourcedPrice"] = null,
  overrides: Partial<ComponentProps<typeof VenueOverviewTab>> = {},
): string {
  const currentVenue: PricedVenue = {
    ...venue(pubUrl),
    sourcedPrice,
  };
  return renderToStaticMarkup(
    createElement(VenueOverviewTab, {
      venue: currentVenue,
      tab: "overview",
      cityId: "london",
      latestContributorPrice: null,
      communityPrices: communityPrices(currentVenue.id),
      experienceLens: "all",
      presenceState: "idle",
      markPresenceHere: noop,
      leavePresenceHere: () => {},
      userLocation: null,
      locationRequestStatus: "idle",
      onRequestLocation: noop,
      onClearLocation: noop,
      onLogTonightPrice: noop,
      onOpenVisitReports: noop,
      priceEntryAllowed: false,
      priceSignInRequested: false,
      priceAuthLoading: false,
      priceFocusRequest: 0,
      ...overrides,
    }),
  );
}

const EVIDENCE_URL = "https://example.com/price-evidence";
vi.mock("@/lib/priceHistoryLoader", () => ({
  loadPriceHistory: async () => new Map([["venue-test", [{
    venueId: "venue-test", venueName: "The Test Arms", priceGbp: 3.6,
    observedOn: "2013-07-14", source: { label: "Archive publisher", url: "https://example.com/archive-evidence", licence: "Quote" },
  }]]]),
}));
vi.mock("@/components/map/useDealPrices", () => ({
  useDealPrices: (venueId: string) => ({ status: "ready", venueId, deals: [{
    id: "deal", venueId, drinkCategory: "beer", drink: "Lager", measure: "pint", measureLabel: "",
    priceGbp: 3.75, schedule: { days: [3], start: "17:00", end: "19:00" },
    reportedAt: "2026-12-01T12:00:00Z", endDate: "2026-12-31", conditions: "With a meal",
  }] }),
}));

function expectNoEvidence(host: HTMLElement) {
  expect(host.textContent).not.toMatch(/publisher|records from|last seen|logged by a PUBMAXXER|menu checked|source read|reported \d/i);
  expect(host.querySelector('a[href*="example.com"]')).toBeNull();
  expect(host.querySelector("time")).toBeNull();
  expect(host.innerHTML).not.toContain(OBSERVED);
  expect(host.innerHTML).not.toContain(EVIDENCE_URL);
}

describe("price views keep figures and omit price evidence", () => {
  it.each(["dataset", "drink-price-update", "pint-drop"] as const)("omits %s evidence in the menu", (lane) => {
    const host = document.createElement("div");
    const row = drink("Evidence publisher", EVIDENCE_URL, OBSERVED, lane === "pint-drop" ? undefined : lane);
    host.innerHTML = renderToStaticMarkup(createElement(DrinkMenu, { drinks: [row] }));
    expect(host.textContent).toContain("£6.40");
    expect(host.textContent).toContain("Test Lager");
    expectNoEvidence(host);
  });

  it.each([false, true])("omits evidence with Price details expanded, compact=%s", async (phonePrice) => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 503 })));
    const currentVenue = venue(EVIDENCE_URL);
    const state = communityPrices(currentVenue.id);
    state.byVenueId.set(currentVenue.id, [
      { venueId: currentVenue.id, drinkCategory: "beer", priceGbp: 5.1, submittedAt: Date.parse(OBSERVED), source: "community" },
      { venueId: currentVenue.id, drinkCategory: "wine", priceGbp: 7.2, submittedAt: Date.parse(OBSERVED), source: "community" },
    ]);
    const host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
    await act(async () => root!.render(createElement(VenueOverviewTab, {
      venue: currentVenue, tab: "overview", phonePrice, cityId: "london", latestContributorPrice: null,
      communityPrices: state, experienceLens: "all", presenceState: "idle",
      markPresenceHere: noop, leavePresenceHere: noop, userLocation: null,
      locationRequestStatus: "idle", onRequestLocation: noop, onClearLocation: noop,
      onLogTonightPrice: noop, onOpenVisitReports: noop, priceEntryAllowed: false,
      priceSignInRequested: false, priceAuthLoading: false, priceFocusRequest: 0,
    })));
    const fold = host.querySelector<HTMLDetailsElement>('#venueFold-price')!;
    expect(fold).not.toBeNull();
    await act(async () => { fold.open = true; fold.dispatchEvent(new Event("toggle", { bubbles: true })); });
    expect(fold.open).toBe(true);
    expect(fold.textContent).toContain("£5.10");
    expect(fold.textContent).toContain("£7.20");
    expect(fold.textContent).toContain("£3.75");
    expect(fold.textContent).toContain("17:00 to 19:00");
    expect(fold.textContent).toContain("ends 2026-12-31");
    expect(fold.textContent).toContain("With a meal");
    expect(fold.textContent).toContain("£3.60");
    expect(fold.textContent).toContain("July 2013");
    expect(fold.querySelector('button[aria-label="Report deal for Lager"]')).not.toBeNull();
    expectNoEvidence(fold);
  });

  it("keeps the baseline and refreshed figures without publisher links", () => {
    for (const source of [null, { provenance: "sourced" as const, sourceLabel: "Evidence publisher", sourceUrl: EVIDENCE_URL, observedAt: OBSERVED }]) {
      const host = document.createElement("div");
      host.innerHTML = renderOverview(EVIDENCE_URL, source);
      expect(host.textContent).toContain("£6.40");
      expectNoEvidence(host);
    }
  });
});
