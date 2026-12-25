import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { VenueSignal } from "@/lib/venueSignal";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import {
  buildMapSplitListGroups,
  mapSplitListPrice,
  type MapSplitListInput,
} from "@/lib/mapSplitList";
import { transitionMapSplitListInspection, type MapSplitListInspection } from "@/lib/mapSplitListInspection";
import { projectedItemIdsInViewport } from "@/lib/mapVenueList";
import { desktopSelectCameraOffset } from "@/lib/sheetSnap";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { Venue } from "@/lib/venues";

describe("inspection return lifecycle", () => {
  const following: MapSplitListInspection<string> = { phase: "following" };
  const inspecting: MapSplitListInspection<string> = { phase: "inspecting", view: "saved rows", scrollTop: 350 };
  const returning: MapSplitListInspection<string> = { ...inspecting, phase: "returning" };
  const settling: MapSplitListInspection<string> = { ...inspecting, phase: "settling" };

  it("holds the chosen rows until both the return map and view settle", () => {
    const opened = transitionMapSplitListInspection(following, { type: "opened", view: "saved rows", scrollTop: 350 });
    expect(opened).toEqual(inspecting);
    expect(transitionMapSplitListInspection(opened, { type: "closed" })).toEqual(returning);
    expect(transitionMapSplitListInspection(returning, { type: "map_idle" })).toEqual(settling);
    expect(transitionMapSplitListInspection(settling, { type: "view_settled" })).toEqual(following);
  });
});

// The list beside the map (components/map/MapSplitList.tsx) and its pure half.
// A fixed clock, because a listing ages.
const NOW = new Date("2026-11-01T12:00:00.000Z");
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

const CENTRE: [number, number] = [-0.13, 51.513];

function venue(overrides: Partial<Venue> & { id: string }): Venue {
  return {
    name: `Pub ${overrides.id}`,
    latitude: 51.513,
    longitude: -0.13,
    cheapestPrice: null,
    prices: [],
    primaryBorough: "Westminster",
    amenities: {},
    ...overrides,
  } as Venue;
}

/** A price row the venue detail carries once the sheet has read it. */
function listedRow(priceGbp: number, readAt: string) {
  return {
    price_gbp: priceGbp,
    pint_name: "Lager",
    pub_url: "https://www.greeneking.co.uk/pubs/greater-london/the-test",
    scraped_at_values: readAt,
  };
}

function input(overrides: Partial<MapSplitListInput>): MapSplitListInput {
  return {
    venues: [],
    basePubs: [],
    restaurants: [],
    venueSignals: new Map(),
    viewportCenter: CENTRE,
    reader: null,
    sort: "cheapest",
    ...overrides,
  };
}

describe("which venues the list shows", () => {
  it("keeps an unpriced cocktail list when no venue has a cocktail price", () => {
    const pub = { id: "base", name: "Base", lng: -0.13, lat: 51.513 } as UkBasePub;
    const groups = buildMapSplitListGroups(input({ venues: [venue({ id: "unknown" })], basePubs: [{ id: "base", name: "Base", priceLabel: "Other pub", pub }], lensPrices: new Map(), lensNoun: "cocktail", lensStatus: "ready", drinkList: true, maxDrinkPence: 500 }));
    expect(groups.venues.map((row) => row.id)).toEqual(["unknown"]);
    expect(groups.basePubs.map((row) => row.id)).toEqual(["base"]);
  });
  it("omits non-pint prices and pints over the desktop budget", () => {
    const prices = [
      venue({ id: "pint", cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: "2026-07-01" }),
      venue({ id: "over", cheapestPrice: 6, priceSource: "Pub menu", priceObservedAt: "2026-07-01" }),
      venue({ id: "meal", cheapestPrice: 45, kind: "restaurant", anchorLabel: "Rib-eye" }),
    ];
    const groups = buildMapSplitListGroups(input({ venues: prices, drinkList: true, maxDrinkPence: 500 }));
    expect(groups.venues.map((row) => row.id)).toEqual(["pint"]);
  });
  it("ranks the UK layer's pubs within a pint cap with the other pubs, and leaves them out of a Wine list", () => {
    const base = (id: string, rankGbp: number | null, estimate?: number) => ({
      id, name: id, priceLabel: "", rankGbp,
      pub: { id, name: id, lng: -0.13, lat: 51.513, ...(estimate ? { estimate: { priceGbp: estimate }, mapEstimateLabel: `£${estimate}` } : {}) } as UkBasePub,
    });
    const basePubs = [base("at-cap", 5), base("over", 5.01), base("unpriced", null), base("estimate", null, 4.5), base("dear-estimate", null, 5.5)];
    const venues = [venue({ id: "pint", cheapestPrice: 4.8, priceSource: "Pub menu", priceObservedAt: "2026-07-01" })];
    const capped = buildMapSplitListGroups(input({ venues, basePubs, sort: "cheapest", drinkList: true, maxDrinkPence: 500 }));
    expect(capped.orderedRows?.map((row) => row.id)).toEqual(["pint", "at-cap", "estimate"]);
    expect(capped.total).toBe(3);
    const wine = buildMapSplitListGroups(input({ venues, basePubs, lensPrices: new Map(), lensNoun: "wine", drinkList: true, maxDrinkPence: 500 }));
    expect(wine.total).toBe(0);
  });
  it("shows the selected Guinness price beside the map, named by its drink alone", () => {
    const lager = { ...listedRow(2.43, "2026-10-01"), pint_name: "Bud Light" };
    const guinness = { ...listedRow(3.32, "2026-10-28"), pint_name: "Guinness", pub_url: "https://www.pint-prices.com/pub/example" };
    const prices = [lager, guinness] as Venue["prices"];
    const withGuinness = venue({ id: "both", cheapestPrice: 2.43, prices });
    const withoutGuinness = venue({ id: "lager", cheapestPrice: 2.43, prices: prices.slice(0, 1) });
    const selection = {
      venues: [withoutGuinness, withGuinness],
      favoritePint: "guinness",
    };
    const rows = buildMapSplitListGroups(input(selection)).venues;

    expect(rows[0]).toMatchObject({
      id: "both",
      price: { figure: "£3.32", caption: "Guinness", rankGbp: 3.32 },
    });
    expect(rows[1]).toMatchObject({
      id: "lager",
      price: { figure: null, caption: "Guinness price unavailable", rankGbp: null },
    });
  });

  it("shows a half-pint figure without allowing it to lead the pint sort", () => {
    const half = venue({ id: "half", cheapestPrice: 3.4, anchorLabel: "Half pint house lager" });
    const pint = venue({ id: "pint", cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: "2026-07-01" });
    expect(mapSplitListPrice(half, undefined).rankGbp).toBeNull();
    expect(mapSplitListPrice(pint, undefined).rankGbp).toBe(5);
    const groups = buildMapSplitListGroups(input({ venues: [half, pint] }));
    expect(groups.venues.map((row) => row.id)).toEqual(["pint", "half"]);
  });
  it("shows a comparable pint instead of a listed half", () => {
    const half = { ...venue({ id: "half", cheapestPrice: 5, priceSource: "Pub menu" }), bundlePrices: { listed: { priceGbp: 3, servingSize: "half pint", sourceUrl: "https://example.com/menu" } } };
    expect(mapSplitListPrice(half, undefined)).toMatchObject({ figure: "£5.00", rankGbp: 5 });
    expect(buildMapSplitListGroups(input({ venues: [half], drinkList: true, maxDrinkPence: 600 })).venues).toEqual([]);
    expect(mapSplitListPrice({ ...half, cheapestPrice: null }, undefined)).toMatchObject({ figure: null, rankGbp: null });
    const prices = [{ price_gbp: 3, measure: "half", pint_name: "Lager", pub_url: "https://example.com/menu" }, { price_gbp: 5, measure: "pint", pint_name: "Lager", pub_url: "https://example.com/menu" }];
    const legacy = venue({ id: "legacy-half", cheapestPrice: 3, prices } as Partial<Venue> & { id: string });
    expect(mapSplitListPrice(legacy, undefined)).toMatchObject({ figure: "£5.00", rankGbp: 5 });
  });
  it("lists only the venues the map projects inside its own view", () => {
    // The canvas publishes membership through projectedItemIdsInViewport, and
    // PubMap hands the list the venues it named: a pin past the canvas edge is
    // not "in view" even when the bounding box would include it.
    const all = [
      venue({ id: "in-view", longitude: -0.13 }),
      venue({ id: "off-canvas", longitude: -0.2 }),
    ];
    const screen: Record<string, { x: number; y: number }> = {
      "in-view": { x: 300, y: 200 },
      "off-canvas": { x: -40, y: 200 },
    };
    const ids = new Set(
      projectedItemIdsInViewport(all, (item) => screen[item.id]!, { width: 800, height: 600 }),
    );
    const visible = all.filter((item) => ids.has(item.id));
    const groups = buildMapSplitListGroups(input({ venues: visible }));
    expect(groups.venues.map((row) => row.id)).toEqual(["in-view"]);
    expect(groups.total).toBe(1);
  });
});

describe("a row's price is the venue sheet's own reading", () => {
  it("prints a drinker's report that waits for a second drinker without a day, and keeps it off the cheapest lead", () => {
    const signal = {
      hasPintDrops: true,
      latestContributorPrice: null,
      provisionalContributorPrice: 3.9,
      provisionalContributorAt: Date.parse("2026-10-30T20:00:00.000Z"),
      pintTrust: "logged-once",
    } as VenueSignal;
    const price = mapSplitListPrice(venue({ id: "venue-drop" }), signal);
    expect(price.figure).toBe("£3.90");
    expect(price.caption).toBe("");
    expect(price.trust).toBe("logged-once");
    expect(price.rankGbp).toBeNull();
    const listed = mapSplitListPrice(venue({ id: "venue-drop", cheapestPrice: 5.5 }), signal);
    expect(listed.figure).toBe("£5.50");
  });

  it("prints the drink lens's price, or the lens's own unknown line", () => {
    const lensPrice: MapLensPrice = {
      venueId: "venue-lens",
      category: "wine",
      categoryLabel: "House wine",
      priceGbp: 6.4,
      observedAt: "2026-10-28",
      source: "community",
    };
    const lens = { prices: new Map([["venue-lens", lensPrice]]), noun: "Wine", status: "ready" as const };
    const priced = mapSplitListPrice(venue({ id: "venue-lens", cheapestPrice: 5 }), undefined, lens);
    expect(priced).toMatchObject({ figure: "£6.40", caption: "House wine", bandGbp: null, rankGbp: 6.4 });
    const unknown = mapSplitListPrice(venue({ id: "venue-other", cheapestPrice: 5 }), undefined, lens);
    expect(unknown.figure).toBeNull();
    expect(unknown.caption).toBe("no matching wine price");
  });
});

describe("a pub opened from the list stays in sight", () => {
  it("carries the pin into the map left of the venue drawer, never under it", () => {
    // 1440 wide: the list takes 432px, the lane runs to 1440, the drawer starts at 800.
    expect(desktopSelectCameraOffset({ left: 432, width: 1008 }, 800)).toEqual([-320, 0]);
    // No drawer, or a drawer with no map beside it, moves nothing.
    expect(desktopSelectCameraOffset({ left: 432, width: 1008 }, null)).toEqual([0, 0]);
    expect(desktopSelectCameraOffset({ left: 0, width: 768 }, 0)).toEqual([0, 0]);
    // A drawer past the lane's right edge leaves the centre alone.
    expect(desktopSelectCameraOffset({ left: 0, width: 800 }, 900)).toEqual([0, 0]);
  });
});
