// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import BoroughPage from "@/app/borough/[slug]/page";
import UnverifiedPubSheet from "@/components/map/UnverifiedPubSheet";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";
import type { UkBasePub } from "@/lib/ukBasePubs";

import { mergeLazyDetailPins } from "@/lib/lazyVenueDetail";
import {
  venueBundlePrices,
  venuePriceLane,
  venuePriceLaneObservedGbp,
  venueSourcedPrice,
  type VenuePriceLane,
  type VenuePriceLaneName,
} from "@/lib/venuePriceLane";
import type { PricedVenue } from "@/lib/priceUpdates";
import { type Venue } from "@/lib/venues";
import { priceStandingFigure, priceStandingFor } from "@/lib/priceTier";
import { mapSplitListPrice } from "@/lib/mapSplitList";
import { buildMapVenueListModel } from "@/lib/mapVenueList";
import { pinsToSlimVenues, slimVenueToPin } from "@/lib/slimPins";
import { zoneEstimatePinStandings } from "@/lib/zonePriceEstimate";
import { computeZonePintIndex, MIN_PRICED_VENUES } from "@/lib/zones";

const boroughData = vi.hoisted(() => ({ venues: [] as Venue[] }));

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/pintPriceLandingDataset.server", () => ({
  loadPintPriceLandingVenues: async () => boroughData.venues,
}));
vi.mock("@/lib/historic", () => ({ loadHistoricPubs: async () => [] }));
vi.mock("@/lib/areaNews.server", () => ({
  loadAreaNews: async () => ({ status: "ready", version: 1, generatedAt: "", entries: [] }),
}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: null, handle: null, identityResolved: true, loading: false, configured: false,
  }),
}));

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    publicPricePresence: "absent",
    id: "venue-1",
    name: "The Test Arms",
    address: "Somewhere",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "Barking and Dagenham",
    visibleBoroughs: [],
    prices: [],
    cheapestPrice: null,
    hasRecordedPrice: false,
    cheapestPint: "",
    averagePrice: null,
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
    ...overrides,
  } as Venue;
}

const SOURCED: PricedVenue["sourcedPrice"] = {
  provenance: "sourced",
  sourceLabel: "pub.example",
  sourceUrl: "https://pub.example",
  observedAt: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
};

function withSourced(venue: Venue): Venue {
  (venue as PricedVenue).sourcedPrice = SOURCED;
  return venue;
}

// One fixture per branch the overview price area can take, plus the empty case
// the first-drop nudge fills. `contributor` is the price passed in beside the
// venue, exactly as the render component receives it as a prop.
const FIXTURES: ReadonlyArray<{
  name: string;
  venue: Venue;
  contributor: number | null | undefined;
  lane: VenuePriceLaneName | null;
}> = [
  {
    name: "unpriced pub — nothing on record",
    venue: makeVenue(),
    contributor: null,
    lane: null,
  },
  {
    name: "unpriced pub — contributor undefined rather than null",
    venue: makeVenue(),
    contributor: undefined,
    lane: null,
  },
  {
    name: "unpriced non-pub carrying an anchor label but no figure",
    venue: makeVenue({ kind: "restaurant", anchorLabel: "Cheapest beer" }),
    contributor: null,
    lane: null,
  },
  {
    name: "contributor price wins over everything below it",
    venue: withSourced(makeVenue({ cheapestPrice: 6.2 })),
    contributor: 5.4,
    lane: "contributor",
  },
  {
    name: "a zero contributor price is still a price",
    venue: makeVenue(),
    contributor: 0,
    lane: "contributor",
  },
  {
    name: "sourced price wins over the baseline",
    venue: withSourced(makeVenue({ cheapestPrice: 6.2 })),
    contributor: null,
    lane: "sourced",
  },
  {
    name: "sourced price with no baseline behind it",
    venue: withSourced(makeVenue()),
    contributor: null,
    lane: "sourced",
  },
  {
    name: "baseline dataset price alone",
    venue: makeVenue({ cheapestPrice: 6.2 }),
    contributor: null,
    lane: "baseline",
  },
  {
    name: "non-pub anchor claim beats the baseline wording",
    venue: makeVenue({
      kind: "restaurant",
      anchorLabel: "Cheapest beer",
      cheapestPrice: 6.2,
    }),
    contributor: null,
    lane: "anchor",
  },
  {
    name: "a pub is never an anchor, however it is labelled",
    venue: makeVenue({ anchorLabel: "Cheapest beer", cheapestPrice: 6.2 }),
    contributor: null,
    lane: "baseline",
  },
];

describe("venuePriceLane — one precedence for the overview price area", () => {
  it.each(FIXTURES)("picks the $lane lane for $name", ({ venue, contributor, lane }) => {
    const decided = venuePriceLane(venue, contributor, venueSourcedPrice(venue));
    expect(decided?.lane ?? null).toBe(lane);
  });

  it("keeps the pin's pint when a detail row costs the same for a half", () => {
    const pin = makeVenue({ cheapestPrice: 5, cheapestPint: "Guinness", measure: "pint" });
    const detail = makeVenue({
      prices: [{ price_gbp: 5, pint_name: "Peroni", measure: "half" } as Venue["prices"][number]],
    });
    const merged = mergeLazyDetailPins([pin], new Map([[detail.id, detail]]))[0]!;
    expect(venuePriceLane(merged, null, null)).toMatchObject({ drinkLabel: "Guinness" });
    expect(venuePriceLane({ ...merged, measure: "bottle" }, null, null)).toMatchObject({ drinkLabel: null });
    expect(venuePriceLane({ ...merged, cheapestPint: "" }, null, null)).toMatchObject({ drinkLabel: null });
  });
});

// The two questions a compact surface asks about a decided lane. Both were
// added for #1426, where a phone chip and the prices-by-drink block each worded
// an absence over a drinker's own report.
describe("what a decided lane answers about itself", () => {
  const LISTED_ROW = {
    priceGbp: 5.4,
    sourceUrl: "https://thecrown.co.uk/drinks",
    observedAt: new Date(Date.now() - 86_400_000).toISOString(),
  };
  const ESTIMATE_ROW = {
    priceGbp: 6.1,
    basis: "regional_baseline:camden",
    sampleSize: 42,
    computedAt: new Date(Date.now() - 86_400_000).toISOString(),
  };
  const PROVISIONAL_ROW = { priceGbp: 4.5, observedAt: Date.now() - 86_400_000 };

  it("hands back the figure its own branch prints, for every observed lane", () => {
    const sourced = withSourced(makeVenue({ cheapestPrice: 5.9 }));
    const cases: ReadonlyArray<[VenuePriceLane, number]> = [
      [venuePriceLane(makeVenue(), 5.4, null)!, 5.4],
      [venuePriceLane(sourced, null, venueSourcedPrice(sourced))!, 5.9],
      [venuePriceLane(makeVenue(), null, null, { listed: LISTED_ROW })!, 5.4],
      [venuePriceLane(makeVenue(), null, null, {}, PROVISIONAL_ROW)!, 4.5],
      [venuePriceLane(makeVenue({ cheapestPrice: 6.2 }), null, null)!, 6.2],
      [
        venuePriceLane(
          makeVenue({ kind: "restaurant", anchorLabel: "Cheapest beer", cheapestPrice: 6.2 }),
          null,
          null,
        )!,
        6.2,
      ],
    ];
    for (const [lane, figure] of cases) {
      expect(venuePriceLaneObservedGbp(lane), lane.lane).toBe(figure);
    }
  });

  it("refuses to hand back a modelled figure, which may only print through priceStandingFigure", () => {
    const estimate = venuePriceLane(makeVenue(), null, null, { estimate: ESTIMATE_ROW })!;
    expect(estimate.lane).toBe("estimate");
    expect(venuePriceLaneObservedGbp(estimate)).toBeNull();
  });
});

// The two lanes the UK price bundle feeds. Their whole job is to sit in the
// right places in one order: a published figure carrying its page and its day
// beats a baseline stamp that often names no publisher, and a modelled figure
// sits below everything anybody observed.
describe("the bundle lanes", () => {
  const LISTED = {
    priceGbp: 5.4,
    sourceUrl: "https://thecrown.co.uk/drinks",
    observedAt: new Date(Date.now() - 86_400_000).toISOString(),
  };
  const ESTIMATE = {
    priceGbp: 6.1,
    basis: "regional_baseline:camden",
    sampleSize: 42,
    computedAt: new Date(Date.now() - 86_400_000).toISOString(),
  };

  it("puts a modelled figure below everything anybody observed", () => {
    expect(venuePriceLane(makeVenue(), null, null, { estimate: ESTIMATE })).toEqual({
      lane: "estimate",
      estimate: ESTIMATE,
    });
    expect(
      venuePriceLane(makeVenue({ cheapestPrice: 6.2 }), null, null, { estimate: ESTIMATE })?.lane,
    ).toBe("baseline");
    expect(
      venuePriceLane(makeVenue(), null, null, { listed: LISTED, estimate: ESTIMATE })?.lane,
    ).toBe("listed");
  });
});

// London pint prices move by fare zone, not pub by pub,
// so a pub with no recorded price reads its zone's middle recorded price. It is
// the lowest lane, and only the published index may produce one.
describe("the fare-zone estimate", () => {
  const PRICED_ZONE_2 = Array.from({ length: MIN_PRICED_VENUES }, (_, index) => ({
    zone: 2,
    cheapestPrice: 5 + index / 10,
  }));
  const PUBLISHED = {
    ...computeZonePintIndex([...PRICED_ZONE_2, { zone: 3, cheapestPrice: 4 }]),
    computedAt: "2026-11-10T00:00:00.000Z",
  };

  it("gives an unpriced pub its zone's middle recorded price, labelled an estimate", () => {
    const lane = venuePriceLane(makeVenue({ zone: 2 }), null, null, venueBundlePrices(makeVenue({ zone: 2 }), PUBLISHED));
    expect(lane).toEqual({
      lane: "estimate",
      estimate: { priceGbp: 5.45, basis: "zone_median", sampleSize: 10, computedAt: PUBLISHED.computedAt, zone: 2 },
    });
    expect(priceStandingFigure(priceStandingFor({ estimate: lane?.lane === "estimate" ? lane.estimate : null }))).toBe("£5.45");
  });

  it.each([true, undefined])("withholds estimates when recorded-price availability is %s", (hasRecordedPrice) => {
    const pin = slimVenueToPin({
      id: "venue-10x17k9", name: "The Kings Head", lat: 51.63, lng: -0.002,
      borough: "Waltham Forest", zone: 2, cheapestPrice: null, hasRecordedPrice,
    });
    expect(zoneEstimatePinStandings([pin], new Map(), PUBLISHED)?.size).toBe(0);
    expect(venueBundlePrices(pin, PUBLISHED)).toEqual({});
    expect(buildMapVenueListModel([pin], null, 1, null, "this view", "ready", "nearest", null, PUBLISHED).rows[0]?.priceLabel).toBe(hasRecordedPrice ? "See price" : "Price TBD");
    expect(mapSplitListPrice(pin, undefined, undefined, PUBLISHED).figure).toBeNull();
    expect(pinsToSlimVenues([pin])[0]?.hasRecordedPrice).toBe(hasRecordedPrice);
  });

  it("estimates nothing from a thin zone, an unknown zone, a non-pub or a client roll-up", () => {
    const rollUp = { ...PUBLISHED, computedAt: undefined };
    expect(venueBundlePrices(makeVenue({ zone: 3 }), PUBLISHED)).toEqual({});
    expect(venueBundlePrices(makeVenue(), PUBLISHED)).toEqual({});
    expect(venueBundlePrices(makeVenue({ zone: 2, kind: "bar" }), PUBLISHED)).toEqual({});
    expect(venueBundlePrices(makeVenue({ zone: 2 }), rollUp)).toEqual({});
  });

  it("puts an estimate on a pin only when the pin holds no price", () => {
    const pins = [
      makeVenue({ id: "bare", zone: 2 }),
      makeVenue({ id: "listed", zone: 2, cheapestPrice: 6.2 }),
      makeVenue({ id: "logged", zone: 2 }),
      makeVenue({ id: "reported", zone: 2 }),
      makeVenue({ id: "empty-read", zone: 2 }),
      { ...makeVenue({ id: "bundle-listed", zone: 2 }), bundlePrices: { listed: {
        priceGbp: 6.45, sourceUrl: "https://guinndex.co.uk/pub/kings-head-chingford-london",
        observedAt: "2026-11-07T18:27:36.845Z", publisher: "Guinndex",
      } } },
    ];
    const signals = new Map([
      ["logged", { latestContributorPrice: 5.9 }],
      ["reported", { latestContributorPrice: null, pintTrust: "logged-once" }],
      ["empty-read", { latestContributorPrice: null, pintTrust: "none" }],
    ]);
    const standings = zoneEstimatePinStandings(pins, signals, PUBLISHED);
    expect([...(standings?.keys() ?? [])]).toEqual(["bare", "reported", "empty-read"]);
    expect(standings?.get("bare")?.standing).toBe("estimate");
  });
});

// The lane one drinker's report earns (issue #1426). Its whole job is to sit
// between the listed row and the baseline, and to be reachable by a drop the
// corroboration gate refuses.
describe("the provisional lane", () => {
  const REPORT = { priceGbp: 4.5, observedAt: "2026-09-03T20:00:00.000Z" };
  const LISTED = {
    priceGbp: 5.4,
    sourceUrl: "https://thecrown.co.uk/drinks",
    observedAt: new Date(Date.now() - 86_400_000).toISOString(),
  };

  it("rides below every other price, and leads only where none is recorded", () => {
    expect(
      venuePriceLane(makeVenue({ cheapestPrice: 6.2 }), null, null, {}, REPORT)?.lane,
    ).toBe("baseline");
    expect(venuePriceLane(makeVenue(), null, null, {}, REPORT)?.lane).toBe("provisional");
    expect(
      venuePriceLane(makeVenue(), null, null, { listed: LISTED }, REPORT),
    ).toMatchObject({ lane: "listed", report: { lane: "provisional" } });
  });
});

describe("the borough price cell", () => {
  const listed = {
    priceGbp: 5.4,
    sourceUrl: "https://pub.example/menu",
    observedAt: new Date().toISOString(),
  };
  const estimate = {
    priceGbp: 6.1,
    basis: "regional_baseline:camden",
    sampleSize: 42,
    computedAt: new Date().toISOString(),
  };

  it.each([
    { name: "contributor over sourced and baseline", pub: withSourced(makeVenue({ cheapestPrice: 6.2, latestContributorPrice: 4.7 })), figure: "£4.70" },
    { name: "zero contributor price", pub: makeVenue({ latestContributorPrice: 0 }), figure: "£0.00" },
    { name: "sourced over baseline", pub: withSourced(makeVenue({ cheapestPrice: 6.2 })), figure: "£6.20" },
    { name: "listed over baseline", pub: makeVenue({ cheapestPrice: 6.2, bundlePrices: { listed } } as Partial<Venue>), figure: "£5.40" },
    { name: "baseline over estimate", pub: makeVenue({ cheapestPrice: 6.2, bundlePrices: { estimate } } as Partial<Venue>), figure: "£6.20" },
    { name: "estimate without an observed price", pub: makeVenue({ bundlePrices: { estimate } } as Partial<Venue>), figure: "£6.10" },
    { name: "no price in any lane", pub: makeVenue(), figure: "No price" },
  ])("renders $name without claiming a priced pub is empty", async ({ pub, figure }) => {
    boroughData.venues = [pub];
    const view = document.createElement("div");
    view.innerHTML = renderToStaticMarkup(await BoroughPage({
      params: Promise.resolve({ slug: "barking-and-dagenham" }),
    }));
    const cell = view.querySelector(".boroughPubRows .rowListTrailing .boroughLedgerLink");
    expect(cell).not.toBeNull();
    expect(cell?.textContent).toBe(figure);
    expect(cell?.querySelectorAll(".listingNoFigure")).toHaveLength(figure === "No price" ? 1 : 0);
  });
});

describe("the base-pub price summary", () => {
  const pub: UkBasePub = {
    id: "venue-uk-n123", name: "The Test Arms", address: "1 Test Street",
    lat: 53.8008, lng: -1.5491, curatedVenueId: "", kind: "pub",
  };

  function renderPrice(rows: CommunityPrice[], status: VenuePriceReadStatus) {
    const state: CommunityPricesState = {
      byVenueId: new Map([[pub.id, rows]]),
      signalsByVenueId: new Map(), freshestByVenueId: new Map(),
      noAlcoholIndexStatus: "idle", loadNoAlcoholIndex: () => {},
      loadDrinkCategoryIndex: () => {}, drinkCategoryIndexStatus: new Map(),
      provisionalBaseVenueIds: new Set(), loadProvisionalBaseVenues: () => {},
      loadVenue: () => {}, venuePriceStatus: new Map([[pub.id, status]]),
      submit: async () => ({ ok: true, attribution: { status: "anonymous" }, price: null, pintTrust: null, confirmationOutcome: null }),
      submitVenueSignal: async () => ({ ok: true }), submitting: false,
      reportPrice: () => {}, reportedIds: new Set(),
    };
    const view = document.createElement("div");
    view.innerHTML = renderToStaticMarkup(createElement(UnverifiedPubSheet, {
      pub, communityPrices: state,
    }));
    return view;
  }

  it("waits for listed prices even after an empty community read", () => {
    const ready = renderPrice([], "ready");
    expect(ready.textContent).not.toContain("No price yet");
    expect(ready.textContent).not.toContain("Nobody has logged");
    for (const status of ["loading", "degraded"] as const) {
      const view = renderPrice([], status);
      expect(view.textContent).not.toContain("No price yet");
      expect(view.textContent).not.toContain("Nobody has logged");
      if (status === "loading") expect(view.querySelector(".unverifiedPubTag")).toBeNull();
      else expect(view.textContent).toContain("Prices unread");
    }
  });
});
