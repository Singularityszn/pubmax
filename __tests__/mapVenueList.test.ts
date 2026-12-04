import { describe, it, expect } from "vitest";

import { drinkLensPriceNoun } from "@/lib/mapExperienceLens";
import {
  buildMapVenueListModel,
  buildLondonRestaurantListModel,
  buildUkBasePubListModel,
  closedMapVenueListModel,
  summarizeListGroups,
  projectedItemIdsInViewport,
  mapVenueListCheapest,
  MAP_VENUE_LIST_LIMIT,
} from "@/lib/mapVenueList";
import { buildMapPeek } from "@/lib/mapPeek";
import { buildPhoneMapVenueListModel } from "@/lib/mapPhoneVenueList";
import { pubsToGeoJSON } from "@/components/map/canvas/geojson";
import { zoneEstimatePinStandings } from "@/lib/zonePriceEstimate";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { Venue } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

// A listed price expires after 180 days (lib/priceTier.ts), so a current fixture reads relative to today.
const RECENT_READ = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);

// Minimal Venue factory — only the fields the list model reads matter.
function venue(overrides: Partial<Venue> & { id: string }): Venue {
  return {
    name: `Pub ${overrides.id}`,
    latitude: 51.5,
    longitude: -0.12,
    cheapestPrice: null,
    priceSource: "Pub menu",
    priceObservedAt: RECENT_READ,
    ...overrides,
  } as Venue;
}

describe("buildMapVenueListModel — the list-toggle gate", () => {
  it.each(["missing", "null"])("ranks the displayed pint when the map signal is %s", (signalState) => {
    const pubs = [venue({ id: "five", cheapestPrice: 5, latestContributorPrice: 8, latestContributorAt: new Date().toISOString() }),
      venue({ id: "six", cheapestPrice: 6 })];
    const signals = signalState === "null" ? new Map([["five", { latestContributorPrice: null }]]) : null;
    const model = buildMapVenueListModel(pubs, null, undefined, null, "this view", "ready", "cheapest", signals);
    expect(model.rows.map((row) => [row.id, row.priceLabel])).toEqual([["five", "£5.00"], ["six", "£6.00"]]);
    expect(mapVenueListCheapest(pubs, null, signals)).toEqual({ venue: pubs[0], priceGbp: 5 });
  });
  it("qualifies capped rows separately and never uses estimates to meet the cap", () => {
    const pubs = [venue({ id: "under", cheapestPrice: 4 }), venue({ id: "over", cheapestPrice: 9 }),
      venue({ id: "unknown", zone: 1 }), venue({ id: "unproven", cheapestPrice: 7.5, priceSource: undefined })];
    const model = buildMapVenueListModel(pubs, null, undefined, null, "this view", "ready", "cheapest", null, {
      rows: [{ zone: 1, medianGbp: 4.5, pricedCount: 50, enough: true }],
      ranked: [], dearest: null, cheapest: null, taxGbp: null, computedAt: "2026-11-10T00:00:00Z",
    }, 5);
    expect(model.rows.map((row) => [row.id, row.capQualification])).toEqual([
      ["under", "match"], ["unproven", "unknown"], ["over", "over"], ["unknown", "unknown"],
    ]);
    expect(model.rows.find((row) => row.id === "unknown")?.priceLabel).not.toContain("est.");
  });
  it("shows a bundle listing instead of a cheaper zone estimate", () => {
    const pub = { ...venue({ id: "listed-bundle", zone: 5 }), bundlePrices: { listed: {
      priceGbp: 6.45, sourceUrl: "https://guinndex.co.uk/pub/kings-head-chingford-london",
      observedAt: "2026-11-07T18:27:36.845Z", publisher: "Guinndex",
    } } };
    const model = buildMapVenueListModel([pub], null, 1, null, "this view", "ready", "nearest", null, {
      rows: [{ zone: 5, medianGbp: 4.6, pricedCount: 51, enough: true }],
      ranked: [], dearest: null, cheapest: null, taxGbp: null, computedAt: "2026-11-10T00:00:00Z",
    });
    expect(model.rows[0]?.priceLabel).toBe("£6.45");
  });

  it("keeps a half pint visible without naming it the cheapest pint", () => {
    const half = venue({ id: "half", cheapestPrice: 3.4, anchorLabel: "Half pint house lager" });
    const pint = venue({ id: "pint", cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: RECENT_READ });
    expect(buildMapVenueListModel([half, pint], null).rows.map((row) => row.id)).toContain("half");
    expect(mapVenueListCheapest([half, pint])?.venue.id).toBe("pint");
  });
  it("is honest-empty on no venues (empty list, no truncation)", () => {
    const model = buildMapVenueListModel([], [-0.12, 51.5]);
    expect(model.rows).toEqual([]);
    expect(model.total).toBe(0);
    expect(model.shown).toBe(0);
    expect(model.truncated).toBe(false);
  });

  it("reports the full on-map total when under the cap", () => {
    const venues = [venue({ id: "a" }), venue({ id: "b" }), venue({ id: "c" })];
    const model = buildMapVenueListModel(venues, null);
    expect(model.total).toBe(3);
    expect(model.shown).toBe(3);
    expect(model.truncated).toBe(false);
  });

  it("keeps every in-view venue keyboard-reachable by default", () => {
    const venues = Array.from({ length: MAP_VENUE_LIST_LIMIT + 5 }, (_, i) =>
      venue({ id: `v${i}` }),
    );
    const model = buildMapVenueListModel(venues, [-0.12, 51.5]);
    expect(model.total).toBe(MAP_VENUE_LIST_LIMIT + 5);
    expect(model.shown).toBe(MAP_VENUE_LIST_LIMIT + 5);
    expect(model.rows).toHaveLength(MAP_VENUE_LIST_LIMIT + 5);
    expect(model.truncated).toBe(false);
  });

  it("applies the row limit after cheapest ranking, including a cheaper pub farther away", () => {
    const pubs = [venue({ id: "near", cheapestPrice: 5, longitude: -0.12 }),
      venue({ id: "far", cheapestPrice: 4, longitude: -0.2 })];
    expect(buildMapVenueListModel(pubs, [-0.12, 51.5], 1, null, "this view", "ready", "cheapest").rows[0]?.id).toBe("far");
  });

  it("honours a custom limit", () => {
    const venues = [venue({ id: "a" }), venue({ id: "b" }), venue({ id: "c" })];
    const model = buildMapVenueListModel(venues, null, 2);
    expect(model.shown).toBe(2);
    expect(model.truncated).toBe(true);
  });
});

describe("projectedItemIdsInViewport", () => {
  it("excludes a geographic bounds corner projected off a pitched, rotated map", () => {
    const rows = [
      { id: "centre", screen: { x: 500, y: 300 } },
      // Inside map.getBounds(), but outside the rendered quadrilateral once
      // pitch and bearing project this north-east corner past the canvas edge.
      { id: "bbox-corner", screen: { x: 1040, y: -35 } },
      { id: "edge", screen: { x: 1000, y: 600 } },
    ];

    expect(
      projectedItemIdsInViewport(
        rows,
        (row) => row.screen,
        { width: 1000, height: 600 },
      ),
    ).toEqual(["centre", "edge"]);
  });

  it("rejects non-finite projection results", () => {
    expect(
      projectedItemIdsInViewport(
        [
          { id: "valid", screen: { x: 1, y: 1 } },
          { id: "invalid", screen: { x: Number.NaN, y: 1 } },
        ],
        (row) => row.screen,
        { width: 10, height: 10 },
      ),
    ).toEqual(["valid"]);
  });

  it("recomputes loaded base-pub membership immediately after a disjoint pan", () => {
    const pubs = [{ id: "old-view" }, { id: "new-view" }];
    const oldProjection = new Map([
      ["old-view", { x: 30, y: 30 }],
      ["new-view", { x: 900, y: 30 }],
    ]);
    const newProjection = new Map([
      ["old-view", { x: -900, y: 30 }],
      ["new-view", { x: 30, y: 30 }],
    ]);
    const viewport = { width: 100, height: 100 };

    expect(
      projectedItemIdsInViewport(
        pubs,
        (pub) => oldProjection.get(pub.id)!,
        viewport,
      ),
    ).toEqual(["old-view"]);
    expect(
      projectedItemIdsInViewport(
        pubs,
        (pub) => newProjection.get(pub.id)!,
        viewport,
      ),
    ).toEqual(["new-view"]);
  });
});

describe("buildMapVenueListModel — ordering (mirrors the eye)", () => {
  it("orders nearest-first to the viewport centre and carries a distance", () => {
    const near = venue({ id: "near", latitude: 51.5, longitude: -0.12 });
    const far = venue({ id: "far", latitude: 51.7, longitude: -0.4 });
    // Input order is far, near — the model must re-sort to near, far.
    const model = buildMapVenueListModel([far, near], [-0.12, 51.5]);
    expect(model.rows.map((r) => r.id)).toEqual(["near", "far"]);
    expect(typeof defined(model.rows[0]).distanceKm).toBe("number");
    expect(defined(model.rows[0]).distanceKm!).toBeLessThan(defined(model.rows[1]).distanceKm!);
  });

  it("preserves filtered map order and omits distance without a viewport fix", () => {
    const model = buildMapVenueListModel(
      [venue({ id: "a" }), venue({ id: "b" })],
      null,
    );
    expect(model.rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(defined(model.rows[0]).distanceKm).toBeUndefined();
  });

  it("treats a non-finite viewport centre as no fix (no crash, input order)", () => {
    const model = buildMapVenueListModel(
      [venue({ id: "a" }), venue({ id: "b" })],
      [Number.NaN, 51.5],
    );
    expect(model.rows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(defined(model.rows[0]).distanceKm).toBeUndefined();
  });

  it("defaults to nearest even when cheaper pubs sit farther away", () => {
    const nearDear = venue({
      id: "near-dear",
      latitude: 51.5,
      longitude: -0.12,
      cheapestPrice: 7.5,
    });
    const farCheap = venue({
      id: "far-cheap",
      latitude: 51.7,
      longitude: -0.4,
      cheapestPrice: 4.2,
    });
    const model = buildMapVenueListModel(
      [farCheap, nearDear],
      [-0.12, 51.5],
      undefined,
      null,
      "this view",
      "ready",
      "nearest",
    );
    expect(model.rows.map((r) => r.id)).toEqual(["near-dear", "far-cheap"]);
  });

  it("cheapest sort ranks priced pubs ascending and leaves unpriced last", () => {
    const nearDear = venue({
      id: "near-dear",
      name: "Near Dear",
      latitude: 51.5,
      longitude: -0.12,
      cheapestPrice: 7.5,
    });
    const farCheap = venue({
      id: "far-cheap",
      name: "Far Cheap",
      latitude: 51.7,
      longitude: -0.4,
      cheapestPrice: 4.2,
    });
    const midUnpriced = venue({
      id: "mid-unpriced",
      name: "Mid Unpriced",
      latitude: 51.55,
      longitude: -0.2,
      cheapestPrice: null,
    });
    const farUnpriced = venue({
      id: "far-unpriced",
      name: "Far Unpriced",
      latitude: 51.75,
      longitude: -0.45,
      cheapestPrice: null,
    });
    const model = buildMapVenueListModel(
      [nearDear, farUnpriced, midUnpriced, farCheap],
      [-0.12, 51.5],
      undefined,
      null,
      "this view",
      "ready",
      "cheapest",
    );
    expect(model.rows.map((r) => r.id)).toEqual([
      "far-cheap",
      "near-dear",
      "mid-unpriced",
      "far-unpriced",
    ]);
    expect(model.rows.find((r) => r.id === "mid-unpriced")?.priceLabel).toBe(
      "Price TBD",
    );
  });

  it("keeps a figure the cheapest order cannot rank ahead of a venue with no price at all", () => {
    // A zone estimate prints a figure but may not lead the cheapest order, so
    // it follows the ranked rows. A nearer venue the map cannot price at all
    // must not jump ahead of that figure.
    const zoneIndex = {
      rows: [{ zone: 1 as const, medianGbp: 4.5, pricedCount: 50, enough: true }],
      ranked: [],
      dearest: null,
      cheapest: null,
      taxGbp: null,
      computedAt: "2026-11-10T00:00:00Z",
    };
    const estimated = venue({
      id: "estimated",
      name: "Estimated Arms",
      latitude: 51.7,
      longitude: -0.4,
      cheapestPrice: null,
      zone: 1,
      publicPricePresence: "absent",
      hasRecordedPrice: false,
    });
    const none = venue({
      id: "none",
      name: "No Price",
      latitude: 51.5,
      longitude: -0.12,
      cheapestPrice: null,
    });
    const model = buildMapVenueListModel(
      [estimated, none],
      [-0.12, 51.5],
      undefined,
      null,
      "this view",
      "ready",
      "cheapest",
      null,
      zoneIndex,
    );
    expect(model.rows.map((r) => r.id)).toEqual(["estimated", "none"]);
    expect(model.rows[0]?.priceLabel).toBe("£4.50");
    expect(model.rows[1]?.priceLabel).toBe("Price TBD");
  });

  it("cheapest sort uses active drink lens prices, not the pint baseline", () => {
    const softCheap = venue({
      id: "soft-cheap",
      latitude: 51.5,
      longitude: -0.12,
      cheapestPrice: 9,
    });
    const softDear = venue({
      id: "soft-dear",
      latitude: 51.51,
      longitude: -0.13,
      cheapestPrice: 3,
    });
    const noSoft = venue({
      id: "no-soft",
      latitude: 51.505,
      longitude: -0.125,
      cheapestPrice: 2,
    });
    const model = buildMapVenueListModel(
      [softDear, noSoft, softCheap],
      [-0.12, 51.5],
      MAP_VENUE_LIST_LIMIT,
      new Map([
        [
          "soft-cheap",
          {
            venueId: "soft-cheap",
            category: "soft-drink",
            categoryLabel: "Soft drink",
            priceGbp: 2.4,
            submittedAt: 2_000,
            source: "community",
          },
        ],
        [
          "soft-dear",
          {
            venueId: "soft-dear",
            category: "soft-drink",
            categoryLabel: "Soft drink",
            priceGbp: 4.8,
            submittedAt: 2_000,
            source: "community",
          },
        ],
      ]),
      "Soft drink",
      "ready",
      "cheapest",
    );
    expect(model.rows.map((r) => r.id)).toEqual([
      "soft-cheap",
      "soft-dear",
      "no-soft",
    ]);
    expect(defined(model.rows[2]).priceLabel).toBe("No soft drink price logged");
  });

  it("cheapest sort prefers map-authority contributor price over the baseline", () => {
    const baselineCheap = venue({
      id: "baseline-cheap",
      latitude: 51.5,
      longitude: -0.12,
      cheapestPrice: 4,
      latestContributorPrice: null,
    });
    const contributorCheaper = venue({
      id: "contributor-cheaper",
      latitude: 51.51,
      longitude: -0.13,
      cheapestPrice: 6,
      latestContributorPrice: null,
    });
    const venueSignals = new Map([
      [
        "contributor-cheaper",
        { hasPintDrops: true, latestContributorPrice: 3.5, latestContributorAt: Date.parse("2026-01-01T12:00:00Z") },
      ],
    ]);
    const model = buildMapVenueListModel(
      [baselineCheap, contributorCheaper],
      [-0.12, 51.5],
      undefined,
      null,
      "this view",
      "ready",
      "cheapest",
      venueSignals,
    );
    expect(model.rows.map((r) => r.id)).toEqual([
      "contributor-cheaper",
      "baseline-cheap",
    ]);
    expect(defined(model.rows[0]).priceLabel).toBe("£3.50");
  });

  it("ignores venue.latestContributorPrice when venueSignals is the map authority", () => {
    const staleOnVenue = venue({
      id: "stale-on-venue",
      latitude: 51.5,
      longitude: -0.12,
      cheapestPrice: 5,
      latestContributorPrice: 2.5,
    });
    const model = buildMapVenueListModel(
      [staleOnVenue],
      [-0.12, 51.5],
      undefined,
      null,
      "this view",
      "ready",
      "nearest",
      null,
    );
    expect(defined(model.rows[0]).priceLabel).toBe("£5.00");
  });

  it("cheapest sort order matches the visible pint price label from venueSignals", () => {
    const dearBaseline = venue({
      id: "dear-baseline",
      latitude: 51.5,
      longitude: -0.12,
      cheapestPrice: 8,
    });
    const cheapViaSignal = venue({
      id: "cheap-via-signal",
      latitude: 51.51,
      longitude: -0.13,
      cheapestPrice: 7,
    });
    const venueSignals = new Map([
      ["cheap-via-signal", { hasPintDrops: false, latestContributorPrice: 3.2, latestContributorAt: Date.parse("2026-01-01T12:00:00Z") }],
    ]);
    const model = buildMapVenueListModel(
      [dearBaseline, cheapViaSignal],
      [-0.12, 51.5],
      undefined,
      null,
      "this view",
      "ready",
      "cheapest",
      venueSignals,
    );
    expect(model.rows.map((r) => r.id)).toEqual([
      "cheap-via-signal",
      "dear-baseline",
    ]);
    expect(defined(model.rows[0]).priceLabel).toBe("£3.20");
    expect(defined(model.rows[1]).priceLabel).toBe("£8.00");
  });
});

describe("buildMapVenueListModel — selection wiring + labels", () => {
  it("carries the real venue id every row's select handler needs", () => {
    const model = buildMapVenueListModel(
      [venue({ id: "abc-123", name: "The Test Arms" })],
      null,
    );
    expect(defined(model.rows[0]).id).toBe("abc-123");
    expect(defined(model.rows[0]).name).toBe("The Test Arms");
  });

  it("formats an honest price label (known price vs TBD)", () => {
    const model = buildMapVenueListModel(
      [
        venue({ id: "priced", cheapestPrice: 4.5 }),
        venue({ id: "unknown", cheapestPrice: null }),
      ],
      null,
    );
    const byId = new Map(model.rows.map((r) => [r.id, r.priceLabel]));
    expect(byId.get("priced")).toBe("£4.50");
    expect(byId.get("unknown")).toBe("Price TBD");
  });

  it("replaces pint figures with dedicated lens prices or honest silence", () => {
    const model = buildMapVenueListModel(
      [
        venue({ id: "soft", cheapestPrice: 6.2 }),
        venue({ id: "unknown", cheapestPrice: 5.8 }),
      ],
      null,
      MAP_VENUE_LIST_LIMIT,
      new Map([
        ["soft", {
          venueId: "soft",
          category: "soft-drink",
          categoryLabel: "Soft drink",
          priceGbp: 3.2,
          submittedAt: 2_000,
          source: "community",
        }],
      ]),
      "Whisky",
    );
    const byId = new Map(model.rows.map((row) => [row.id, row.priceLabel]));
    expect(byId.get("soft")).toBe("Soft drink · £3.20");
    expect(byId.get("unknown")).toBe("No whisky price logged");
  });

  it("carries venue kind and accessible type labels", () => {
    const model = buildMapVenueListModel(
      [
        venue({ id: "legacy" }),
        venue({ id: "bar", kind: "bar" }),
        venue({ id: "food", kind: "food" }),
      ],
      null,
    );
    const byId = new Map(model.rows.map((row) => [row.id, row]));
    expect(byId.get("legacy")).toMatchObject({ typeLabel: "Pub" });
    expect(byId.get("bar")).toMatchObject({
      kind: "bar",
      typeLabel: "Bar",
    });
    expect(byId.get("food")).toMatchObject({
      kind: "food",
      typeLabel: "Late food",
    });
  });

  it("carries complete non-pub anchor provenance with the compact price", () => {
    const model = buildMapVenueListModel(
      [
        venue({
          id: "bar",
          kind: "bar",
          cheapestPrice: 18,
          anchorLabel: "House cocktail",
          anchorObservedAt: "2025-07-26",
          anchorSourceUrl: "https://www.bar.example/menu",
        }),
      ],
      null,
    );

    expect(model.rows[0]).toMatchObject({
      priceLabel: "£18.00",
      anchor: {
        label: "House cocktail",
        sourceUrl: "https://www.bar.example/menu",
      },
    });
  });

  it("does not expose a bare non-pub price without complete provenance", () => {
    const model = buildMapVenueListModel(
      [venue({ id: "bar", kind: "bar", cheapestPrice: 18 })],
      null,
    );

    expect(model.rows[0]).toMatchObject({
      priceLabel: "Price TBD",
      anchor: null,
    });
  });
});

describe("buildUkBasePubListModel", () => {
  const basePubs: UkBasePub[] = [
    {
      id: "venue-uk-n-far",
      name: "Far Arms",
      address: "",
      lat: 53.9,
      lng: -1.8,
      curatedVenueId: "",
      kind: "pub",
    },
    {
      id: "venue-uk-n-near",
      name: "Near Arms",
      address: "",
      lat: 53.8008,
      lng: -1.5491,
      curatedVenueId: "",
      kind: "pub",
    },
  ];

  it("keeps rendered base pubs separate, bounded, and nearest-first", () => {
    const model = buildUkBasePubListModel(basePubs, [-1.5491, 53.8008], 1);

    expect(model.total).toBe(2);
    expect(model.shown).toBe(1);
    expect(model.truncated).toBe(true);
    expect(model.rows[0]).toMatchObject({
      id: "venue-uk-n-near",
      name: "Near Arms",
      priceLabel: "Other pub",
      pub: basePubs[1],
    });
  });
});

describe("buildMapVenueListModel — the accessible parallel to the pins", () => {
  const lensPrices = new Map();

  it("says nothing extra when the drink index answered in full", () => {
    const model = buildMapVenueListModel(
      [venue({ id: "unknown", cheapestPrice: 5.8 })],
      null,
      MAP_VENUE_LIST_LIMIT,
      lensPrices,
      "Whisky",
      "ready",
    );
    expect(model.coverageNote).toBeNull();
    expect(defined(model.rows[0]).priceLabel).toBe("No whisky price logged");
  });

  it("never tells a non-visual reader a failed read was an empty city", () => {
    // The row is often read on its own, so BOTH it and the note have to carry
    // the finding: sighted users get the visible note either way.
    const model = buildMapVenueListModel(
      [venue({ id: "unknown", cheapestPrice: 5.8 })],
      null,
      MAP_VENUE_LIST_LIMIT,
      lensPrices,
      "Whisky",
      "degraded",
    );
    expect(model.coverageNote).toContain("could not read the whisky prices");
    expect(defined(model.rows[0]).priceLabel).toBe("Whisky price could not be read");
    expect(defined(model.rows[0]).priceLabel).not.toContain("logged");
  });

  it("keeps a truncated-but-successful read out of the failure wording", () => {
    const model = buildMapVenueListModel(
      [venue({ id: "unknown", cheapestPrice: 5.8 })],
      null,
      MAP_VENUE_LIST_LIMIT,
      lensPrices,
      "Whisky",
      "partial",
    );
    expect(model.coverageNote).toContain("part of the whisky prices");
    expect(model.coverageNote).not.toContain("could not");
    expect(defined(model.rows[0]).priceLabel).toBe("No whisky price in what we read");
  });

  it("uses a coffee noun for unknown rows and coverage, never pint wording", () => {
    const noun = drinkLensPriceNoun("coffee");
    const model = buildMapVenueListModel(
      [venue({ id: "unknown", cheapestPrice: 5.8 })],
      null,
      MAP_VENUE_LIST_LIMIT,
      new Map(),
      noun,
      "ready",
    );
    expect(defined(model.rows[0]).priceLabel).toBe("No coffee price logged");
    expect(model.coverageNote).toBeNull();
    expect(defined(model.rows[0]).priceLabel).not.toMatch(/pint|beer|alcohol-free/i);

    const degraded = buildMapVenueListModel(
      [venue({ id: "unknown", cheapestPrice: 5.8 })],
      null,
      MAP_VENUE_LIST_LIMIT,
      new Map(),
      noun,
      "degraded",
    );
    expect(degraded.coverageNote).toContain("coffee prices");
    expect(defined(degraded.rows[0]).priceLabel).toBe("Coffee price could not be read");
    expect(JSON.stringify(degraded)).not.toContain("alcohol-free or soft drink");
  });

  it("leaves the pint default with no lens wording at all", () => {
    const model = buildMapVenueListModel(
      [venue({ id: "priced", cheapestPrice: 4.5 })],
      null,
      MAP_VENUE_LIST_LIMIT,
      null,
      "Whisky",
      "degraded",
    );
    expect(model.coverageNote).toBeNull();
    expect(defined(model.rows[0]).priceLabel).toBe("£4.50");
  });
});

describe("buildLondonRestaurantListModel", () => {
  const restaurant = (id: string, name: string, lat: number, lng: number) => ({
    id,
    name,
    address: "",
    lat,
    lng,
    kind: "restaurant" as const,
  });
  const near = restaurant("venue-osm-n1", "Near Kitchen", 51.5126, -0.1269);
  const far = restaurant("venue-osm-n2", "Far Kitchen", 51.53, -0.1);

  it("lists the restaurants in view nearest the centre first, with no price", () => {
    const model = buildLondonRestaurantListModel([far, near], [-0.127, 51.5125]);
    expect(model.rows.map((row) => row.id)).toEqual(["venue-osm-n1", "venue-osm-n2"]);
    expect(model.rows.every((row) => row.priceLabel === "Restaurant · no listed price")).toBe(
      true,
    );
    expect(model.rows[0]?.distanceKm).toBeLessThan(0.05);
    expect(model).toMatchObject({ total: 2, shown: 2, truncated: false });
  });

  it("says when it holds back rows past its limit", () => {
    const model = buildLondonRestaurantListModel([far, near], [-0.127, 51.5125], 1);
    expect(model).toMatchObject({ total: 2, shown: 1, truncated: true });
    expect(model.rows.map((row) => row.id)).toEqual(["venue-osm-n1"]);
  });
});

describe("summarizeListGroups", () => {
  const group = (ids: string[], total = ids.length, truncated = false) => ({
    rows: ids.map((id) => ({ id })),
    total,
    shown: ids.length,
    truncated,
  });

  it("counts every group and names the first row of the first non-empty group", () => {
    expect(
      summarizeListGroups([group([]), group(["venue-uk-1"], 3, true), group(["venue-osm-n1"])]),
    ).toEqual({ total: 4, shown: 2, truncated: true, firstRowId: "venue-uk-1" });
  });

  it("lets a restaurant take focus when it is the only row", () => {
    expect(summarizeListGroups([group([]), group([]), group(["venue-osm-n1"])]).firstRowId).toBe(
      "venue-osm-n1",
    );
  });
});

// The full model sorts and labels every venue in view. It was rebuilt on every
// camera frame and every venue tap while the list was closed and drew nothing,
// a long task inside the /map tap's frame on a phone (map-p99-vitals-tail).
describe("closedMapVenueListModel — a closed list carries its count and no rows", () => {
  it("keeps the count the chrome prints, and builds no rows", () => {
    const venues = [venue({ id: "a" }), venue({ id: "b" }), venue({ id: "c" })];
    const open = buildMapVenueListModel(venues, [-0.12, 51.5]);
    const closed = closedMapVenueListModel(venues.length);
    expect(closed.total).toBe(open.total);
    expect(closed.rows).toEqual([]);
    expect(closed.shown).toBe(0);
    expect(closed.coverageNote).toBeNull();
    expect(summarizeListGroups([closed]).firstRowId).toBeUndefined();
  });

  it("is honest-empty on an empty view", () => {
    expect(closedMapVenueListModel(0)).toEqual({
      rows: [],
      total: 0,
      shown: 0,
      truncated: false,
      coverageNote: null,
    });
  });

});


describe("phone list price evidence", () => {
  const phoneRow = (...input: Parameters<typeof buildPhoneMapVenueListModel>) => buildPhoneMapVenueListModel(...input).rows[0];
  it("prints the figure the desktop row prints beside a listed bundle row", () => {
    const pub = { ...venue({ id: "listed", cheapestPrice: 4, prices: [] }), bundlePrices: { listed: {
      priceGbp: 6.45, sourceUrl: "https://example.com/menu", publisher: "Pub menu", observedAt: RECENT_READ,
    } } };
    const row = phoneRow([pub], null);
    expect(row?.priceEvidence).toEqual({ priceGbp: 6.45, priceLabel: "£6.45" });
    expect(row?.priceLabel).toBe("£6.45");
    const [pin] = pubsToGeoJSON([{ ...pub, amenities: { food: false, cocktails: false, beerGarden: false, liveSports: false, liveMusic: false, pubQuiz: false, darts: false, pool: false, happyHour: false, karaoke: false, nonAlcoholic: false } }], new Map(), null).features;
    expect(pin?.properties?.priceLabel).toBe("£6.45");
    const cheaper = venue({ id: "cheaper", cheapestPrice: 5 });
    const sorted = buildPhoneMapVenueListModel([pub, cheaper], null, undefined, null, "this view", "ready", "cheapest");
    expect(sorted.rows.map((item) => item.id)).toEqual(["cheaper", "listed"]);
    const desktop = buildMapVenueListModel([pub, cheaper], null, 1, null, "this view", "ready", "cheapest");
    expect(desktop.rows.map((item) => [item.id, item.priceLabel])).toEqual([["cheaper", "£5.00"]]);
    expect(mapVenueListCheapest([pub, cheaper])).toEqual({ venue: cheaper, priceGbp: 5 });
  });
  it.each([
    { priceSource: undefined, priceObservedAt: "2026-11-07" },
    { priceSource: "Pub menu", priceObservedAt: undefined },
    { priceSource: "Pub menu", priceObservedAt: "not-a-date" },
  ])("prints a figure with incomplete evidence: %o", (evidence) => {
    const pub = venue({ id: "incomplete", cheapestPrice: 4, prices: [], ...evidence });
    expect(phoneRow([pub], null)?.priceEvidence).toEqual({ priceGbp: 4, priceLabel: "£4.00" });
  });
  it("prints a drinker report's figure with or without its date", () => {
    const pub = venue({ id: "report", cheapestPrice: 4, prices: [] });
    for (const signal of [{ latestContributorPrice: 5 }, { latestContributorPrice: 5, latestContributorAt: Date.parse("2026-11-20T12:00:00Z") }]) {
      expect(phoneRow([pub], null, undefined, null, "this view", "ready", "nearest", new Map([[pub.id, signal]]))?.priceEvidence)
        .toEqual({ priceGbp: 5, priceLabel: "£5.00" });
    }
  });
  it.each([{ observedAt: "2026-11-20" }, {}])("prints the selected drink's figure with its label, never the pint: %o", (dated) => {
    const pub = venue({ id: "wine", cheapestPrice: 4, prices: [] });
    const prices = new Map([[pub.id, { venueId: pub.id, category: "wine" as const, categoryLabel: "Wine", priceGbp: 7, source: "community" as const, ...dated }]]);
    expect(phoneRow([pub], null, undefined, prices)?.priceEvidence).toEqual({ priceGbp: 7, priceLabel: "Wine · £7.00" });
  });
  it("keeps the anchor item label with its price", () => {
    const pub = venue({ id: "cocktail", kind: "bar", prices: [], cheapestPrice: 9, anchorLabel: "House cocktail", anchorObservedAt: "2026-11-20", anchorSourceUrl: "https://example.com/menu" });
    expect(phoneRow([pub], null)?.priceEvidence?.priceLabel).toBe("House cocktail · £9.00");
  });
  it("ranks comparable pints ahead of a cheaper half pint on every map view", () => {
    const half = venue({ id: "half", kind: "bar", cheapestPrice: 3.4, anchorLabel: "Half pint lager", anchorObservedAt: "2026-11-20", anchorSourceUrl: "https://example.com/menu" });
    const pint = venue({ id: "pint", kind: "pub", cheapestPrice: 5 });
    const venues = [half, pint];
    expect(buildPhoneMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["pint", "half"]);
    expect(buildMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["pint", "half"]);
    expect(buildMapPeek({ ready: true, venues })).toMatchObject({ status: "answer", answer: { venueId: "pint", priceGbp: 5 } });
  });
  it("does not attach an anchor to a contributor price", () => {
    const bar = venue({ id: "bar", kind: "bar", cheapestPrice: 3.4, anchorLabel: "Half pint lager", anchorObservedAt: "2026-11-20", anchorSourceUrl: "https://example.com/menu" });
    const signals = new Map([[bar.id, { latestContributorPrice: 5 }]]);
    expect(phoneRow([bar], null, undefined, null, "this view", "ready", "nearest", signals)?.priceEvidence?.priceLabel).toBe("£5.00");
    expect(buildMapVenueListModel([bar], null, undefined, null, "this view", "ready", "nearest", signals).rows[0]).toMatchObject({ priceLabel: "£5.00", anchor: null });
    const other = venue({ id: "other", cheapestPrice: 6 });
    const venues = [other, bar];
    expect(buildPhoneMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest", signals).rows.map(row => row.id)).toEqual(["bar", "other"]);
    expect(buildMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest", signals).rows.map(row => row.id)).toEqual(["bar", "other"]);
    expect(buildMapPeek({ ready: true, venues, venueSignals: signals })).toMatchObject({ status: "answer", answer: { venueId: "bar", priceGbp: 5, anchor: null, lineLabel: null } });
  });
  it("ranks a listed pint using its own price despite a half-pint anchor", () => {
    const bar = { ...venue({ id: "bar-listed", kind: "bar", cheapestPrice: 3.4, anchorLabel: "Half pint lager", anchorObservedAt: "2026-11-20", anchorSourceUrl: "https://example.com/menu" }), bundlePrices: { listed: { priceGbp: 4, sourceUrl: "https://example.com/menu", publisher: "Pub menu", observedAt: RECENT_READ } } };
    const other = venue({ id: "other-pint", cheapestPrice: 5 });
    const venues = [other, bar];
    expect(buildPhoneMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["bar-listed", "other-pint"]);
    expect(buildMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["bar-listed", "other-pint"]);
    expect(buildMapPeek({ ready: true, venues })).toMatchObject({ status: "answer", answer: { venueId: "bar-listed", priceGbp: 4 } });
  });
  it("orders phone prices by the figure shown", () => {
    const pubs = [venue({ id: "undated", cheapestPrice: 2, prices: [], priceObservedAt: undefined }), venue({ id: "near", cheapestPrice: 5, prices: [] }),
      venue({ id: "far", cheapestPrice: 5, prices: [], longitude: -0.2 }), venue({ id: "cheaper", cheapestPrice: 4, prices: [], longitude: -0.3 })];
    const ids = (sortMode: "nearest" | "cheapest") => buildPhoneMapVenueListModel(pubs, [-0.12, 51.5], undefined, null, "this view", "ready", sortMode).rows.map((row) => row.id);
    expect(ids("cheapest")).toEqual(["undated", "cheaper", "near", "far"]);
    expect(ids("nearest")).toEqual(["undated", "near", "far", "cheaper"]);
  });
  it("ranks zone estimates with listed prices before applying the row limit", () => {
    const pubs = [venue({ id: "listed", cheapestPrice: 5 }),
      venue({ id: "estimate", cheapestPrice: null, zone: 1, publicPricePresence: "absent", hasRecordedPrice: false }),
      venue({ id: "undated", cheapestPrice: 2, priceObservedAt: undefined })];
    const zoneIndex = { rows: [{ zone: 1 as const, medianGbp: 4.5, pricedCount: 50, enough: true }],
      ranked: [], dearest: null, cheapest: null, taxGbp: null, computedAt: "2026-11-10T00:00:00Z" };
    const model = buildPhoneMapVenueListModel(pubs, null, 2, null, "this view", "ready", "cheapest", null, zoneIndex);
    expect(model.rows.map((row) => [row.id, row.priceEvidence?.priceLabel])).toEqual([
      ["undated", "£2.00"], ["estimate", "£4.50"],
    ]);
    expect(model.truncated).toBe(true);
    const desktop = buildMapVenueListModel(pubs, null, 2, null, "this view", "ready", "cheapest", null, zoneIndex);
    expect(desktop.rows.map((row) => [row.id, row.priceLabel])).toEqual([
      ["undated", "£2.00"], ["estimate", "£4.50"],
    ]);
    expect(mapVenueListCheapest(pubs, null, null, zoneIndex)).toEqual({ venue: pubs[2], priceGbp: 2 });
    expect(mapVenueListCheapest(pubs.slice(0, 2), null, null, zoneIndex)).toEqual({ venue: pubs[1], priceGbp: 4.5 });
  });
  it.each([
    { lane: "listed", pub: venue({ id: "listed", cheapestPrice: 6.45, prices: [] }), figure: "£6.45" },
    { lane: "aged", pub: venue({ id: "aged", cheapestPrice: 5.2, prices: [], priceObservedAt: "2023-01-10" }), figure: "£5.20" },
    { lane: "estimate", pub: venue({ id: "estimate", cheapestPrice: null, prices: [], zone: 1, publicPricePresence: "absent", hasRecordedPrice: false }), figure: "£4.50" },
  ])("prints the pin's figure on the phone and desktop rows for a $lane price", ({ pub, figure }) => {
    const zoneIndex = { rows: [{ zone: 1 as const, medianGbp: 4.5, pricedCount: 50, enough: true }],
      ranked: [], dearest: null, cheapest: null, taxGbp: null, computedAt: "2026-11-10T00:00:00Z" };
    const [pin] = pubsToGeoJSON([{ ...pub, amenities: {} } as Venue], new Map(), null, null, null, null, null, zoneEstimatePinStandings([pub], new Map(), zoneIndex)).features;
    const args: Parameters<typeof buildMapVenueListModel> = [[pub], null, undefined, null, "this view", "ready", "nearest", null, zoneIndex];
    expect(pin?.properties?.priceLabel).toBe(figure);
    expect(buildMapVenueListModel(...args).rows[0]?.priceLabel).toBe(figure);
    expect(phoneRow(...args)?.priceEvidence?.priceLabel).toBe(figure);
  });
});
