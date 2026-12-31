import { describe, it, expect } from "vitest";
import { drinkComparePair, drinkCompareRows } from "@/lib/mapDrinkCompare";
import { buildMapSplitListGroups } from "@/lib/mapSplitList";

import {
  buildMapVenueListModel,
  buildUkBasePubListModel,
  basePintPrices,
  basePintSearchRows,
  buildLondonRestaurantListModel,
  mapVenueListCheapest,
} from "@/lib/mapVenueList";
import { ukBasePubsWithEstimateLabels, type UkBasePub } from "@/lib/ukBasePubs";
import type { Venue } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

const LIST_LIMIT = 60;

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
  it("keeps a half pint visible without naming it the cheapest pint", () => {
    const half = venue({ id: "half", cheapestPrice: 3.4, anchorLabel: "Half pint house lager" });
    const pint = venue({ id: "pint", cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: RECENT_READ });
    expect(buildMapVenueListModel([half, pint], null).rows.map((row) => row.id)).toContain("half");
    expect(mapVenueListCheapest([half, pint])?.venue.id).toBe("pint");
  });
  it("does not rank a cocktail anchor as the cheapest pint", () => {
    const bar = venue({ id: "bar", kind: "bar", cheapestPrice: 3, anchorLabel: "House cocktail", anchorObservedAt: RECENT_READ, anchorSourceUrl: "https://example.com/menu" });
    const pint = venue({ id: "pint", cheapestPrice: 5 });
    const model = buildMapVenueListModel([bar, pint], null, undefined, null, "this view", "ready", "cheapest");
    expect(model.rows.map((row) => row.id)).toEqual(["pint", "bar"]);
    expect(mapVenueListCheapest([bar, pint])?.venue.id).toBe("pint");
  });
});

describe("buildMapVenueListModel — ordering (mirrors the eye)", () => {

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
      LIST_LIMIT,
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
    expect(defined(model.rows[2]).priceLabel).toBe("No matching soft drink price");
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

  it("replaces pint figures with dedicated lens prices or honest silence", () => {
    const model = buildMapVenueListModel(
      [
        venue({ id: "soft", cheapestPrice: 6.2 }),
        venue({ id: "unknown", cheapestPrice: 5.8 }),
      ],
      null,
      LIST_LIMIT,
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
    expect(byId.get("unknown")).toBe("No matching whisky price");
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

  it("answers a pound limit with matching local pints, cheapest first", () => {
    const day = "2026-11-18";
    const { rows } = buildUkBasePubListModel([
      { ...basePubs[0]!, listedPint: [499, day] },
      { ...basePubs[1]!, listedPint: [500, day] },
      { ...basePubs[0]!, id: "venue-uk-n7", name: "Seven", listedPint: [350, day] },
      { ...basePubs[1]!, id: "venue-uk-n8", mapEstimateLabel: "£2.00" },
      { ...basePubs[0]!, id: "venue-uk-n87", name: "The Three Tuns - LSE Student Union", listedPint: [100, day] },
      { ...basePubs[0]!, id: "venue-ie-n9", currency: "EUR", listedPint: [300, day] },
    ], null);
    expect(basePintSearchRows(rows, null).map(({ name }) => name)).toEqual(["Seven", "Far Arms", "Near Arms"]);
    expect(basePintSearchRows(rows, 499).map(({ name }) => name)).toEqual(["Seven", "Far Arms"]);
    expect(basePintSearchRows(rows, 500).map(({ name }) => name)).toEqual(["Seven", "Far Arms", "Near Arms"]);
  });

  it("compares recorded euro pints in an Irish view and never applies a pound limit", () => {
    const day = "2026-11-18";
    const { rows } = buildUkBasePubListModel([
      { ...basePubs[0]!, id: "venue-ie-n8", currency: "EUR", listedPint: [725, day] },
      { ...basePubs[1]!, id: "venue-ie-n9", currency: "EUR", listedPint: [655, day] },
      { ...basePubs[1]!, id: "venue-ie-n10", currency: "EUR" },
    ], null);
    expect(basePintSearchRows(rows, null).map((row) => row.priceLabel)).toEqual(["€6.55", "€7.25"]);
    expect(basePintSearchRows(rows, 800)).toEqual([]);
    const prices = new Map([["venue-ie-n8", 680], ["venue-ie-n10", 695]]);
    expect([...basePintPrices(rows, 699, "EUR")]).toEqual([["venue-ie-n9", 655]]);
    expect([...basePintPrices(rows, 699, "EUR", new Map([...prices, ["venue-ie-away", 600]]))].sort())
      .toEqual([["venue-ie-n10", 695], ["venue-ie-n8", 680]]);
    expect(basePintSearchRows(rows, 694, "EUR", prices).map((row) => row.priceLabel)).toEqual(["€6.80"]);
    expect(basePintSearchRows(rows, 695, "EUR", prices).map((row) => row.priceLabel)).toEqual(["€6.80", "€6.95"]);
    expect(basePintSearchRows(rows, null, "EUR", new Map())).toEqual([]);
  });

  it("orders Dublin by the pint on the pin and compares only pounds in a mixed view", () => {
    const day = "2026-12-01";
    const origin: [number, number] = [-6.2637, 53.3443];
    const pubs: UkBasePub[] = [
      { ...basePubs[1]!, id: "venue-ie-n1", lng: origin[0], lat: origin[1], currency: "EUR", listedPint: [800, day] },
      { ...basePubs[0]!, id: "venue-ie-n2", kind: "bar", lng: -6.265, lat: origin[1], currency: "EUR", listedPint: [720, day], loggedPint: [600, day] },
      { ...basePubs[1]!, id: "venue-ie-n3", lng: -6.264, lat: origin[1], currency: "EUR" },
    ];
    const order = (view: UkBasePub[]) => {
      const { rows } = buildUkBasePubListModel(view, origin);
      const desktop = buildMapSplitListGroups({ venues: [], basePubs: rows, restaurants: [], viewportCenter: origin,
        venueSignals: new Map(), reader: null, sort: "cheapest" });
      const comparison = drinkCompareRows({ baseRows: rows, venues: [], origin, lensPrices: null,
        signals: null, zoneIndex: null, maxPence: null, pintLabel: "Pint" });
      return {
        list: desktop.orderedRows?.map(({ id }) => id),
        shelf: drinkComparePair(comparison, "cheapest").map(({ id, note }) => [id, note]),
      };
    };
    expect(order(pubs)).toEqual({
      list: ["venue-ie-n2", "venue-ie-n1", "venue-ie-n3"],
      shelf: [["venue-ie-n2", "€2.00 less"], ["venue-ie-n1", "Closest"]],
    });
    const { rows } = buildUkBasePubListModel([...pubs, {
      ...pubs[1]!, id: "venue-ie-n4", name: "Students' Union Bar",
    }], origin);
    expect([...basePintPrices(rows, 600, "EUR")]).toEqual([["venue-ie-n2", 600]]);
    const mixed = order([...pubs, { ...basePubs[0]!, listedPint: [900, day] }]);
    expect(mixed.list?.[0]).toBe("venue-uk-n-far");
    expect(mixed.shelf).toEqual([["venue-uk-n-far", "Only price here"]]);
    const near = { id: "near", name: "Near", distanceKm: 0.1, price: 9, serving: "Pint" };
    expect(drinkComparePair([near, { ...near, id: "far", distanceKm: 1, price: 6, basePub: pubs[1] }], "cheapest")).toEqual([]);
  });

  it("uses an estimate only while public price absence is confirmed", () => {
    const pub = { ...basePubs[0]!, estimate: { priceGbp: 4.5, basis: "locality" as const, sampleSize: 3, detail: "Nottingham", computedAt: "2026-01-01" } };
    const withPresence = (value: "absent" | "present" | "unknown") =>
      defined(ukBasePubsWithEstimateLabels([pub], null, new Map([[pub.id, value]]))[0]);
    const estimated = withPresence("absent");
    expect(estimated.mapEstimateLabel).toBe("£4.50");
    for (const value of ["present", "unknown"] as const) expect(withPresence(value).mapEstimateLabel).toBeUndefined();
    expect(ukBasePubsWithEstimateLabels([estimated], null, new Map())[0]?.mapEstimateLabel).toBeUndefined();
  });
});

describe("buildMapVenueListModel — the accessible parallel to the pins", () => {
  const lensPrices = new Map();

  it("never tells a non-visual reader a failed read was an empty city", () => {
    // The row is often read on its own, so BOTH it and the note have to carry
    // the finding: sighted users get the visible note either way.
    const model = buildMapVenueListModel(
      [venue({ id: "unknown", cheapestPrice: 5.8 })],
      null,
      LIST_LIMIT,
      lensPrices,
      "Whisky",
      "degraded",
    );
    expect(model.coverageNote).toContain("could not read the whisky prices");
    expect(defined(model.rows[0]).priceLabel).toBe("Whisky price could not be read");
    expect(defined(model.rows[0]).priceLabel).not.toContain("logged");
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
});

