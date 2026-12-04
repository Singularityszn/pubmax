import { peekPriceChip } from "@/lib/pubMap";
// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import BoroughPage from "@/app/borough/[slug]/page";
import UnverifiedPubSheet from "@/components/map/UnverifiedPubSheet";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { VenuePriceReadStatus } from "@/lib/mapExperienceLens";
import type { UkBasePub } from "@/lib/ukBasePubs";

import { isVenueUnpriced } from "@/lib/firstDropNudge";
import {
  venueBundlePrices,
  venueOldListedPrice,
  venuePriceLane,
  venuePriceFallbackPending,
  venuePriceLaneIsDrinkerLog,
  venuePriceLaneObservedGbp,
  venueSourcedPrice,
  type VenuePriceLane,
  type VenuePriceLaneName,
} from "@/lib/venuePriceLane";
import { mergePriceUpdates, type PricedVenue } from "@/lib/priceUpdates";
import { NO_PINT_PRICE_CAP, type Venue } from "@/lib/venues";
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

describe("a pub's price while its reads settle", () => {
  const estimate: VenuePriceLane = {
    lane: "estimate",
    estimate: { priceGbp: 6.5, computedAt: "2026-10-06T12:00:00.000Z", basis: "regional_baseline:camden", sampleSize: 8 },
  };

  it("holds an estimate until both price reads answer", () => {
    expect(venuePriceFallbackPending(estimate, "loading", "ready")).toBe(true);
    expect(venuePriceFallbackPending(estimate, "ready", "idle")).toBe(true);
    expect(venuePriceFallbackPending(estimate, "ready", "ready")).toBe(false);
  });

  it("does not claim an empty pub before its reads answer", () => {
    expect(venuePriceFallbackPending(null, "idle", "idle")).toBe(true);
    expect(venuePriceFallbackPending(null, "ready", "ready")).toBe(false);
  });

  it("keeps an observed price during a refresh and lets failed reads settle", () => {
    expect(venuePriceFallbackPending({ lane: "contributor", contributorPrice: 4.7 }, "loading", "idle"))
      .toBe(false);
    expect(venuePriceFallbackPending(estimate, "degraded", "unavailable")).toBe(false);
  });
});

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

  it("agrees with the first-drop gate on every fixture", () => {
    // #1413: isVenueUnpriced used to restate this ordering by hand, so a lane
    // added or reordered in the render component would leave the nudge behind.
    for (const { name, venue, contributor, lane } of FIXTURES) {
      expect(isVenueUnpriced(venue, contributor), name).toBe(lane === null);
    }
  });

  it("carries the figure its branch prints, so the render re-tests nothing", () => {
    // The lane is a discriminated union rather than a bare name: the overview
    // branches used to narrow `latestContributorPrice` and `sourcedPrice`
    // themselves, which is the restated precedence this module replaces.
    const contributor = venuePriceLane(makeVenue(), 5.4, null);
    expect(contributor).toEqual({ lane: "contributor", contributorPrice: 5.4 });

    // The sourced row carries the attribution AND the figure, because a sourced
    // observation overwrites `cheapestPrice` in `mergePriceUpdates` and the
    // attribution itself holds no price a compact surface could print.
    const sourcedVenue = withSourced(makeVenue({ cheapestPrice: 5.9 }));
    expect(venuePriceLane(sourcedVenue, null, venueSourcedPrice(sourcedVenue))).toEqual({
      lane: "sourced",
      sourcedPrice: SOURCED,
      cheapestPrice: 5.9,
    });

    // A baseline nobody published: the fixture carries no price rows, so no
    // publisher, so the figure earns no listing and says so.
    expect(venuePriceLane(makeVenue({ cheapestPrice: 6.2 }), null, null)).toEqual({
      lane: "baseline",
      cheapestPrice: 6.2,
      standing: "none",
      publisher: null,
      observedOn: null,
    });

    const anchored = makeVenue({
      kind: "restaurant",
      anchorLabel: "Cheapest beer",
      cheapestPrice: 6.2,
    });
    expect(venuePriceLane(anchored, null, null)).toEqual({
      lane: "anchor",
      anchorLabel: "Cheapest beer",
      cheapestPrice: 6.2,
    });
  });

  it("covers every lane plus the empty case", () => {
    const covered = new Set(FIXTURES.map((fixture) => fixture.lane));
    expect(covered).toEqual(new Set(["anchor", "contributor", "sourced", "baseline", null]));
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

  it("calls a lane a drinker's log only where a drinker logged it", () => {
    const sourced = withSourced(makeVenue({ cheapestPrice: 5.9 }));
    const logged: ReadonlyArray<VenuePriceLane> = [
      venuePriceLane(makeVenue(), 5.4, null)!,
      venuePriceLane(makeVenue(), null, null, {}, PROVISIONAL_ROW)!,
      { lane: "aged", agedPrice: 4.5, observedAt: null },
      { lane: "disputed", split: { prices: [4.5, 4.7], reporters: 2 }, observedAt: null },
    ];
    const notLogged: ReadonlyArray<VenuePriceLane> = [
      venuePriceLane(sourced, null, venueSourcedPrice(sourced))!,
      venuePriceLane(makeVenue(), null, null, { listed: LISTED_ROW })!,
      venuePriceLane(makeVenue({ cheapestPrice: 6.2 }), null, null)!,
      venuePriceLane(makeVenue(), null, null, { estimate: ESTIMATE_ROW })!,
      venuePriceLane(
        makeVenue({ kind: "restaurant", anchorLabel: "Cheapest beer", cheapestPrice: 6.2 }),
        null,
        null,
      )!,
    ];
    for (const lane of logged) {
      expect(venuePriceLaneIsDrinkerLog(lane), lane.lane).toBe(true);
    }
    for (const lane of notLogged) {
      expect(venuePriceLaneIsDrinkerLog(lane), lane.lane).toBe(false);
    }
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

  it("puts a listed price above the baseline", () => {
    expect(
      venuePriceLane(makeVenue({ cheapestPrice: 6.2 }), null, null, { listed: LISTED }),
    ).toEqual({ lane: "listed", listed: LISTED });
  });

  it("keeps a recorded price ahead of an estimate", () => {
    const today = Date.parse("2026-11-23T12:00:00.000Z");
    const april = { priceGbp: 5.85, sourceUrl: "https://guinndex.example/pub", observedAt: "2026-04-11", publisher: "Guinndex" };
    const estimate = { ...ESTIMATE, computedAt: "2026-11-23T07:45:21.844Z" };
    const old = { priceGbp: 5.85, observedAt: "2026-04-11", publisher: "Guinndex" };

    expect(venuePriceLane(makeVenue(), null, null, { listed: april, estimate }, null, null, null, today))
      .toMatchObject({ lane: "old", old });
    expect(venuePriceLane(makeVenue(), null, null, { listed: april }, null, null, null, today))
      .toMatchObject({ lane: "old", old });
    expect(venueOldListedPrice(makeVenue(), { listed: april }, today)).toMatchObject(old);
    const lane = venuePriceLane(makeVenue(), null, null, { listed: april, estimate }, null, null, null, today);
    expect(peekPriceChip(lane, { listed: april, estimate })?.figure).toBe("£5.85");
    expect(venuePriceLane(makeVenue(), 6.2, null, { listed: april, estimate }, null, null, null, today))
      .toMatchObject({ lane: "contributor", contributorPrice: 6.2 });

    const stamped = makeVenue({ cheapestPrice: 5.85, priceSource: "Guinndex", priceObservedAt: "2026-04-11" });
    expect(venuePriceLane(stamped, null, null, { estimate }, null, null, null, today)).toMatchObject({ lane: "old", old });
    expect(venuePriceLane(stamped, null, null, {}, null, null, null, today)).toMatchObject({ lane: "old", old });
    expect(venueOldListedPrice(stamped, {}, today)).toMatchObject(old);

    const demoted = makeVenue({ oldListedPrice: old });
    expect(venueOldListedPrice(demoted, {}, today)).toEqual(old);
    expect(venuePriceLane(demoted, null, null, {}, null, null, null, today)).toEqual({ lane: "old", old });
    expect(venuePriceLane(demoted, null, null, { estimate }, null, null, null, today)).toEqual({ lane: "old", old });

    const current = makeVenue({ cheapestPrice: 5.2, priceSource: "Guinndex", priceObservedAt: "2026-11-01" });
    expect(venuePriceLane(current, null, null, {}, null, null, null, today)?.lane).toBe("baseline");
    expect(venueOldListedPrice(current, {}, today)).toBeNull();
  });

  it("keeps a live contributor price and a sourced price above it", () => {
    expect(venuePriceLane(makeVenue(), 5.9, null, { listed: LISTED })?.lane).toBe("contributor");
    const sourcedVenue = withSourced(makeVenue());
    expect(
      venuePriceLane(sourcedVenue, null, venueSourcedPrice(sourcedVenue), { listed: LISTED })?.lane,
    ).toBe("sourced");
  });

  it("keeps an expired price update ahead of older listings and estimates", () => {
    const now = Date.parse("2026-11-23T12:00:00Z");
    const venue = mergePriceUpdates([makeVenue({ cheapestPrice: 4 })], [{
      venueKey: "pub", price: 5.75, source: { label: "Pub", url: "https://pub.example" }, observedAt: "2026-04-11",
    }], () => "pub")[0]!;
    const listed = { priceGbp: 4.5, sourceUrl: "https://pub.example/old", observedAt: "2026-03-01" };
    const estimate = { ...ESTIMATE, computedAt: "2026-11-23T07:45:21Z" };
    for (const bundle of [{}, { estimate }, { listed, estimate }]) {
      const lane = venuePriceLane(venue, null, venue.sourcedPrice, bundle, null, null, null, now);
      expect(lane).toMatchObject({ lane: "old", old: { priceGbp: 5.75, observedAt: "2026-04-11" } });
      expect(peekPriceChip(lane, bundle)?.figure).toBe("£5.75");
    }
    expect(venuePriceLane(venue, 6.2, venue.sourcedPrice, {}, null, null, null, now))
      .toMatchObject({ lane: "contributor", contributorPrice: 6.2 });
  });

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

  // ONE DRINKER'S REPORT SUPERSEDES A MODELLED FIGURE FOR THE SAME PUB AND DRINK.
  // Issue #1362 asked which cities may show an estimate and what corroborates
  // one, and the answer is that nothing new corroborates it: the existing Pint
  // Drop does. A lone in-window report is somebody who was actually there, so
  // it takes the area off the estimate. It stays below every corroborated lane, so this is a
  // swap of one unauthoritative claim for a better one, never a promotion.
  it("lets one drinker's report supersede a modelled figure", () => {
    const PROVISIONAL = { priceGbp: 4.5, observedAt: Date.now() - 86_400_000 };

    expect(
      venuePriceLane(makeVenue(), null, null, { estimate: ESTIMATE }, PROVISIONAL),
    ).toEqual({
      lane: "provisional",
      provisionalPrice: 4.5,
      observedAt: PROVISIONAL.observedAt,
    });

    // And the report has not become authoritative by displacing it: a published
    // page and a live contributor price both still outrank it.
    expect(
      venuePriceLane(makeVenue(), null, null, { listed: LISTED, estimate: ESTIMATE }, PROVISIONAL)
        ?.lane,
    ).toBe("listed");
    expect(
      venuePriceLane(makeVenue(), 5.9, null, { estimate: ESTIMATE }, PROVISIONAL)?.lane,
    ).toBe("contributor");
  });

  it("leaves a venue with nothing unpriced, and takes it off the nudge once the bundle answers", () => {
    expect(isVenueUnpriced(makeVenue(), null)).toBe(true);
    expect(isVenueUnpriced(makeVenue(), null, { estimate: ESTIMATE })).toBe(false);
  });

  it("reads an absent bundle as an empty answer rather than as no price", () => {
    // A surface that has not asked the bundle passes nothing, and the lane it
    // gets back is the one it always had.
    expect(venueBundlePrices(makeVenue())).toEqual({});
    expect(venuePriceLane(makeVenue({ cheapestPrice: 6.2 }), null, null)?.lane).toBe("baseline");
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
    expect(buildMapVenueListModel([pin], null, 1, null, "this view", "ready", "nearest", null, PUBLISHED).rows[0]?.priceLabel).toBe("Price TBD");
    expect(mapSplitListPrice(pin, undefined, undefined, PUBLISHED).figure).toBeNull();
    expect(pinsToSlimVenues([pin])[0]?.hasRecordedPrice).toBe(hasRecordedPrice);
  });

  it.each([undefined, "unknown", "absent"] as const)("shows an estimate while public-price presence is %s", (publicPricePresence) => {
    const pub = makeVenue({ zone: 2, publicPricePresence });
    expect(zoneEstimatePinStandings([pub], new Map(), PUBLISHED)?.get(pub.id)?.priceGbp).toBe(5.45);
    expect(buildMapVenueListModel([pub], null, 1, null, "this view", "ready", "nearest", null, PUBLISHED).rows[0]?.priceLabel).toBe("£5.45");
    expect(mapSplitListPrice(pub, undefined, undefined, PUBLISHED).figure).toContain("5.45");
  });

  it("withholds an estimate once a public price is known to be present", () => {
    const pub = makeVenue({ zone: 2, publicPricePresence: "present" });
    expect(zoneEstimatePinStandings([pub], new Map(), PUBLISHED)?.has(pub.id)).toBe(false);
    expect(buildMapVenueListModel([pub], null, 1, null, "this view", "ready", "nearest", null, PUBLISHED).rows[0]?.priceLabel).toBe("Price TBD");
    expect(mapSplitListPrice(pub, undefined, undefined, PUBLISHED).figure).toBeNull();
  });

  it("keeps the estimate through saved slim pins", () => {
    const pin = makeVenue({ zone: 2 });
    const restored = slimVenueToPin(pinsToSlimVenues([pin])[0]!);
    expect(restored.publicPricePresence).toBeUndefined();
    expect(zoneEstimatePinStandings([restored], new Map(), PUBLISHED)?.get(pin.id)?.priceGbp).toBe(5.45);
  });

  it("uses published bundle availability for pins whose shards carry no price metadata", () => {
    const listed = makeVenue({ id: "listed", zone: 2, hasRecordedPrice: undefined });
    const empty = makeVenue({ id: "empty", zone: 2, hasRecordedPrice: undefined });
    const published = { ...PUBLISHED, recordedPintVenueIds: ["listed"] };
    const standings = zoneEstimatePinStandings([listed, empty], new Map(), published);
    expect(standings?.has("listed")).toBe(false);
    expect(standings?.get("empty")?.priceGbp).toBe(5.45);
    expect(venueBundlePrices(listed, published)).toEqual({});
    expect(buildMapVenueListModel([listed, empty], null, 2, null, "this view", "ready", "nearest", null, published)
      .rows.map((row) => row.priceLabel)).toEqual(["Price TBD", "£5.45"]);
    expect(mapSplitListPrice(listed, undefined, undefined, published).figure).toBeNull();
    expect(mapSplitListPrice(empty, undefined, undefined, published).figure).toContain("5.45");
    expect(venueBundlePrices({ ...empty, hasRecordedPrice: true }, published)).toEqual({});
  });

  it("never displaces a recorded price", () => {
    const priced = makeVenue({ zone: 2, cheapestPrice: 6.2 });
    expect(venuePriceLane(priced, null, null, venueBundlePrices(priced, PUBLISHED))?.lane).toBe("baseline");
    expect(venuePriceLane(makeVenue({ zone: 2 }), 5.9, null, venueBundlePrices(makeVenue({ zone: 2 }), PUBLISHED))?.lane)
      .toBe("contributor");
  });

  it("estimates nothing from a thin zone, an unknown zone, a non-pub or a client roll-up", () => {
    const rollUp = { ...PUBLISHED, computedAt: undefined };
    expect(venueBundlePrices(makeVenue({ zone: 3 }), PUBLISHED)).toEqual({});
    expect(venueBundlePrices(makeVenue(), PUBLISHED)).toEqual({});
    expect(venueBundlePrices(makeVenue({ zone: 2, kind: "bar" }), PUBLISHED)).toEqual({});
    expect(venueBundlePrices(makeVenue({ zone: 2 }), rollUp)).toEqual({});
  });

  it("replaces the borough baseline estimate, so a pub prints one estimate everywhere", () => {
    const borough = { priceGbp: 6.63, basis: "regional_baseline:westminster", sampleSize: 40, computedAt: "2026-10-05T00:00:00.000Z" };
    const chain = { ...borough, basis: "chain_menu" };
    const withBundle = (estimate: typeof borough) =>
      ({ ...makeVenue({ zone: 2 }), bundlePrices: { estimate } }) as Venue;
    expect(venueBundlePrices(withBundle(borough), PUBLISHED).estimate).toMatchObject({ basis: "zone_median", priceGbp: 5.45 });
    expect(venueBundlePrices(withBundle(chain), PUBLISHED).estimate).toEqual(chain);
  });

  it.each(["confirmed", "corroborated", "disputed", "logged-once", "unchecked", "aged-out"])(
    "keeps a %s report ahead of the zone estimate",
    (pintTrust) => {
      const pub = makeVenue({ zone: 2 });
      expect(zoneEstimatePinStandings([pub], new Map([[pub.id, { latestContributorPrice: null, pintTrust }]]), PUBLISHED)?.size)
        .toBe(0);
    },
  );

  it("keeps the pin estimate after a successful empty Pint Drop read", () => {
    const pub = makeVenue({ zone: 2 });
    const before = zoneEstimatePinStandings([pub], new Map(), PUBLISHED);
    const after = zoneEstimatePinStandings([pub], new Map([[pub.id, { latestContributorPrice: null, pintTrust: "none" }]]), PUBLISHED);
    expect(after?.get(pub.id)).toEqual(before?.get(pub.id));
    expect(after?.get(pub.id)).toMatchObject({ standing: "estimate", priceGbp: 5.45 });
  });

  it("keeps a tapped pin's estimate while its own reads run, and changes it only when they land", () => {
    const pub = makeVenue({ zone: 2 });
    const pinLabel = (signals: Map<string, { latestContributorPrice: number | null; pintTrust?: string }>) => {
      const standing = zoneEstimatePinStandings([pub], signals, PUBLISHED)?.get(pub.id);
      return standing ? priceStandingFigure(standing) : null;
    };
    // While the reads run, or after they fail, the pin holds what it had.
    expect(pinLabel(new Map())).toBe("£5.45");
    expect(pinLabel(new Map([[pub.id, { latestContributorPrice: null, pintTrust: "none" }]]))).toBe("£5.45");
    expect(pinLabel(new Map([[pub.id, { latestContributorPrice: 5.9 }]]))).toBeNull();
    expect(pinLabel(new Map([[pub.id, { latestContributorPrice: null, pintTrust: "logged-once" }]]))).toBeNull();
  });

  it("prints no estimate on a pin while a pint price cap is on", () => {
    const pub = makeVenue({ zone: 2 });
    expect(zoneEstimatePinStandings([pub], new Map(), PUBLISHED, 5)?.has(pub.id) ?? false).toBe(false);
    expect(zoneEstimatePinStandings([pub], new Map(), PUBLISHED, 7)?.has(pub.id) ?? false).toBe(false);
    expect(zoneEstimatePinStandings([pub], new Map(), PUBLISHED, NO_PINT_PRICE_CAP)?.get(pub.id)?.priceGbp).toBe(5.45);
    expect(zoneEstimatePinStandings([pub], new Map(), PUBLISHED, Number.POSITIVE_INFINITY)?.get(pub.id)?.priceGbp).toBe(5.45);
  });

  it("puts an estimate on a pin only when the pin holds no price and no drop", () => {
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
    expect([...(standings?.keys() ?? [])]).toEqual(["bare", "empty-read"]);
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

  it("prices a pub the dataset left unpriced", () => {
    expect(venuePriceLane(makeVenue(), null, null, {}, REPORT)).toEqual({
      lane: "provisional",
      provisionalPrice: 4.5,
      observedAt: "2026-09-03T20:00:00.000Z",
    });
  });

  it("sits above the baseline and below the listed row", () => {
    expect(
      venuePriceLane(makeVenue({ cheapestPrice: 6.2 }), null, null, {}, REPORT)?.lane,
    ).toBe("provisional");
    expect(
      venuePriceLane(makeVenue(), null, null, { listed: LISTED }, REPORT)?.lane,
    ).toBe("listed");
  });

  it("keeps the corroborated contributor price and a sourced price above it", () => {
    expect(venuePriceLane(makeVenue(), 5.9, null, {}, REPORT)?.lane).toBe("contributor");
    const sourcedVenue = withSourced(makeVenue());
    expect(
      venuePriceLane(sourcedVenue, null, venueSourcedPrice(sourcedVenue), {}, REPORT)?.lane,
    ).toBe("sourced");
  });

  it("takes an epoch observedAt as readily as an ISO one", () => {
    const epoch = venuePriceLane(makeVenue(), null, null, {}, {
      priceGbp: 4.5,
      observedAt: 1_757_000_000_000,
    });
    expect(epoch?.lane).toBe("provisional");
  });

  it("refuses a report with no usable figure", () => {
    expect(
      venuePriceLane(makeVenue(), null, null, {}, {
        priceGbp: Number.NaN,
        observedAt: null,
      }),
    ).toBeNull();
  });

  it("takes the pub off the first-drop nudge", () => {
    expect(isVenueUnpriced(makeVenue(), null)).toBe(true);
    expect(isVenueUnpriced(makeVenue(), null, {}, REPORT)).toBe(false);
  });
});

// A slim pin reaches the sheet before its detail rows do. The index already
// stamped the publisher and read day the list row prints, so the sheet must
// word the same evidence rather than claim "publisher not recorded" and then
// flip a moment later (live audit, The Boot, 18 Nov 2026).
describe("the baseline lane's index stamp", () => {
  const STAMPED = {
    cheapestPrice: 4.8,
    priceSource: "Pint Prices",
    priceObservedAt: "2026-11-09",
  };

  it("carries the slim index's publisher and read day until the detail rows land", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2026, 10, 22, 12));
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const lane = venuePriceLane(makeVenue(STAMPED), null, null);
    expect(lane).toMatchObject({
      lane: "baseline",
      cheapestPrice: 4.8,
      listedIndex: { label: "Pint Prices", observedOn: "2026-11-09" },
      observedOn: "2026-11-09",
    });
  });

  it("prefers the detail row's own evidence once it has landed", () => {
    const venue = makeVenue({
      ...STAMPED,
      prices: [{
        price_gbp: 4.8,
        pint_name: "FOSTERS",
        pub_url: "https://www.pint-prices.com/pub/example/The%20Boot",
        scraped_at_values: "2026-11-09T13:07:13+00:00",
      } as Venue["prices"][number]],
    });
    const lane = venuePriceLane(venue, null, null);
    expect(lane).toMatchObject({
      lane: "baseline",
      publisher: { label: "Pint Prices" },
      observedOn: "2026-11-09",
    });
    expect(lane?.lane === "baseline" && lane.listedIndex).toBeUndefined();
  });

  it("keeps an expired stamp only as an old price, never as the pub's price", () => {
    const venue = makeVenue({ ...STAMPED, priceObservedAt: "2020-01-01" });
    expect(venuePriceLane(venue, null, null)).toBeNull();
    expect(venueOldListedPrice(venue, {})).toEqual({
      priceGbp: venue.cheapestPrice,
      observedAt: "2020-01-01",
      publisher: "Pint Prices",
      sourceUrl: null,
    });
  });

  it("does not call a recorded publisher missing when its listing has aged out", () => {
    // A named publisher whose read day is past the listed window is stale
    // evidence, not absent evidence: the old price keeps the publisher.
    const venue = makeVenue({
        cheapestPrice: 4.8,
        prices: [{
          price_gbp: 4.8,
          pint_name: "FOSTERS",
          pub_url: "https://www.pint-prices.com/pub/example/The%20Boot",
          scraped_at_values: "2020-01-01T13:07:13+00:00",
        } as Venue["prices"][number]],
      });
    expect(venuePriceLane(venue, null, null)).toBeNull();
    expect(venueOldListedPrice(venue, {})).toMatchObject({
      priceGbp: 4.8,
      observedAt: "2020-01-01",
      publisher: "Pint Prices",
    });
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
  const price: CommunityPrice = {
    venueId: pub.id, drinkCategory: "beer", priceGbp: 4.6,
    submittedAt: Date.now(), source: "community", corroborations: 1,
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

  it("shows a lone community report before no-price framing", () => {
    const view = renderPrice([price], "ready");
    expect(view.textContent).toContain("£4.60");
    expect(view.querySelector(".unverifiedPubTag")?.textContent).toBe("Price");
    expect(view.textContent).not.toContain("No price yet");
    expect(view.textContent).not.toContain("Nobody has logged");
  });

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
