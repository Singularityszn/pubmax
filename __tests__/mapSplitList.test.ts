import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { VenueSignal } from "@/lib/venueSignal";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import {
  MAP_SPLIT_LIST_NO_PRICE,
  buildMapSplitListGroups,
  mapSplitListFacts,
  mapSplitListMembershipKey,
  mapSplitListPrice,
  mapSplitListVenues,
  pageMapSplitListGroups,
  sortMapSplitListRows,
  type MapSplitListInput,
} from "@/lib/mapSplitList";
import { floatingMapListOpen, splitListShown } from "@/lib/mapSplitListFocus";
import { transitionMapSplitListInspection, type MapSplitListInspection } from "@/lib/mapSplitListInspection";
import { projectedItemIdsInViewport } from "@/lib/mapVenueList";
import { peekPriceChip } from "@/lib/pubMap";
import { desktopSelectCameraOffset, restingRightDrawerLeft } from "@/lib/sheetSnap";
import { venuePriceLane } from "@/lib/venuePriceLane";
import { usesDrinkPriceList } from "@/lib/mapDrinkList";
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

  it.each([following, inspecting, returning, settling])("releases $phase for an explicit new view", (state) => {
    expect(transitionMapSplitListInspection(state, { type: "released" })).toEqual(following);
  });

  it.each([following, inspecting, returning])("refuses a premature view settlement in $phase", (state) => {
    expect(transitionMapSplitListInspection(state, { type: "view_settled" })).toBe(state);
  });

  it("ignores idle before the drawer closes and permits a new inspection during return", () => {
    expect(transitionMapSplitListInspection(inspecting, { type: "map_idle" })).toBe(inspecting);
    expect(transitionMapSplitListInspection(returning, { type: "opened", view: "other rows", scrollTop: 75 }))
      .toEqual({ phase: "inspecting", view: "other rows", scrollTop: 75 });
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
  it("keeps unpriced pubs on the uncapped pint list and ranks them after priced pubs", () => {
    const pubs = [venue({ id: "unpriced" }), venue({ id: "priced", cheapestPrice: 4.2, priceSource: "Pub menu", priceObservedAt: "2026-10-20" })];
    const base = { id: "base", name: "Base", lng: -0.13, lat: 51.513 } as UkBasePub;
    const groups = buildMapSplitListGroups(input({ venues: pubs, basePubs: [{ id: "base", name: "Base", priceLabel: "Other pub", pub: base }], drinkList: usesDrinkPriceList("beer", "all", null) }));
    expect(groups.venues.map((row) => row.id)).toEqual(["priced", "unpriced"]);
    expect(groups.basePubs.map((row) => row.id)).toEqual(["base"]);
  });
  it("orders priced base pubs ahead of unpriced curated pubs when sorted by cheapest", () => {
    const pub = { id: "base", name: "Base", lng: -0.13, lat: 51.513, listedPint: [410, "2026-10-20"] } as UkBasePub;
    const groups = buildMapSplitListGroups(input({ venues: [venue({ id: "unpriced" })], basePubs: [{ id: "base", name: "Base", priceLabel: "£4.10", rankGbp: 4.1, pub }] }));
    const page = pageMapSplitListGroups(groups, 40);
    expect(page.orderedRows?.map((row) => row.id)).toEqual(["base", "unpriced"]);
    const nearby = { ...pub, lng: CENTRE[0], lat: CENTRE[1] };
    const nearest = buildMapSplitListGroups(input({ sort: "nearest", venues: Array.from({ length: 40 }, (_, i) => venue({ id: `far-${i}`, longitude: -0.14 })), basePubs: [{ id: "base", name: "Base", priceLabel: "£4.10", rankGbp: 4.1, pub: nearby }] }));
    expect(pageMapSplitListGroups(nearest, 40).orderedRows?.[0]?.id).toBe("base");
  });
  it("lists the coffee lens's pilot cafes at their pin figure when no pub has a coffee price", () => {
    const cafes = [
      { id: "venue-osm-a", name: "A", lng: -0.077, lat: 51.525, priceGbp: 4.7, drink: "flat white" as const },
      { id: "venue-osm-b", name: "B", lng: -0.078, lat: 51.524, priceGbp: 3.7, drink: "latte" as const },
    ];
    const groups = buildMapSplitListGroups(input({ venues: [venue({ id: "pub" })], cafes, lensPrices: new Map(), lensNoun: "coffee", lensStatus: "ready", drinkList: true, maxDrinkPence: 500 }));
    expect(groups.venues).toEqual([]);
    expect(groups.cafes.map((row) => [row.id, row.price?.figure, row.price?.caption])).toEqual([["venue-osm-b", "£3.70", "Latte"], ["venue-osm-a", "£4.70", "Flat white"]]);
    expect(groups.total).toBe(2);
  });
  it("keeps an unpriced cocktail list when no venue has a cocktail price", () => {
    const pub = { id: "base", name: "Base", lng: -0.13, lat: 51.513 } as UkBasePub;
    const groups = buildMapSplitListGroups(input({ venues: [venue({ id: "unknown" })], basePubs: [{ id: "base", name: "Base", priceLabel: "Other pub", pub }], lensPrices: new Map(), lensNoun: "cocktail", lensStatus: "ready", drinkList: true, maxDrinkPence: 500 }));
    expect(groups.venues.map((row) => row.id)).toEqual(["unknown"]);
    expect(groups.basePubs.map((row) => row.id)).toEqual(["base"]);
  });
  it("limits the desktop drink list to priced venues within the budget", () => {
    const venues = [venue({ id: "cheap" }), venue({ id: "dear" }), venue({ id: "unknown" })];
    const lensPrices = new Map([4, 6].map((priceGbp, index) => {
      const venueId = venues[index]!.id;
      return [venueId, { venueId, category: "coffee" as const, categoryLabel: "Coffee", priceGbp, source: "listed-menu" as const }] as const;
    }));
    const groups = buildMapSplitListGroups(input({ venues, lensPrices, drinkList: true, maxDrinkPence: 500 }));
    expect(groups.venues.map((row) => row.id)).toEqual(["cheap"]);
  });
  it("includes only known Wine prices at or under the desktop cap", () => {
    const venues = [venue({ id: "at-cap", cheapestPrice: 8 }), venue({ id: "over-cap", cheapestPrice: 8 }), venue({ id: "unknown", cheapestPrice: 5 })];
    const lensPrices = new Map([
      ["at-cap", { venueId: "at-cap", category: "wine" as const, categoryLabel: "Wine", priceGbp: 5, source: "community" as const }],
      ["over-cap", { venueId: "over-cap", category: "wine" as const, categoryLabel: "Wine", priceGbp: 5.01, source: "community" as const }],
    ]);
    const groups = buildMapSplitListGroups(input({ venues, lensPrices, drinkList: true, maxDrinkPence: 500 }));
    expect(groups.venues.map((row) => row.id)).toEqual(["at-cap"]);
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
  it("ranks an unrecorded listed beer serving as a pint", () => {
    const pub = { ...venue({ id: "venue-1137z1c", cheapestPrice: null }), bundlePrices: { listed: { priceGbp: 6, drinkLabel: "Amstel", servingSize: "unknown", sourceUrl: "https://example.com/menu", observedAt: "2026-11-22" } } };
    expect(mapSplitListPrice(pub, undefined).rankGbp).toBe(6);
  });
  it("ranks an old recorded pint by its displayed price", () => {
    const old = venue({ id: "old", cheapestPrice: 4, priceSource: "Pub menu", priceObservedAt: "2020-01-01" });
    const current = venue({ id: "current", cheapestPrice: 5, priceSource: "Pub menu", priceObservedAt: "2026-07-01" });
    expect(mapSplitListPrice(old, undefined)).toMatchObject({ figure: "£4.00", rankGbp: 4 });
    expect(buildMapSplitListGroups(input({ venues: [current, old] })).venues.map((row) => row.id)).toEqual(["old", "current"]);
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

  it("follows the live view while Search as I move the map is on", () => {
    const visible = [venue({ id: "a" })];
    const filtered = [venue({ id: "a" }), venue({ id: "b" })];
    expect(
      mapSplitListVenues({ followMap: true, visible, filtered, heldIds: new Set(["b"]) }),
    ).toBe(visible);
  });

  it("removes prices above a newly read cap before the visible snapshot settles", () => {
    const visible = [venue({ id: "under" }), venue({ id: "over" }), venue({ id: "unknown" })];
    const filtered = visible.filter(({ id }) => id !== "over");
    const shown = mapSplitListVenues({ followMap: true, visible, filtered, heldIds: null });
    expect(shown.map(({ id }) => id)).toEqual(["under", "unknown"]);
  });

  it("keeps the view it last searched while the toggle is off, through the live filters", () => {
    const filtered = [venue({ id: "a" }), venue({ id: "c" })];
    const shown = mapSplitListVenues({
      followMap: false,
      visible: [venue({ id: "z" })],
      filtered,
      // "b" was in the searched view but a filter has since taken it off the map.
      heldIds: new Set(["a", "b"]),
    });
    expect(shown.map((item) => item.id)).toEqual(["a"]);
  });

  it("names a membership by its ids alone, whatever order they arrive in", () => {
    const key = mapSplitListMembershipKey({ venueIds: ["b", "a"], basePubIds: [], restaurantIds: ["r"] });
    expect(key).toBe(mapSplitListMembershipKey({ venueIds: ["a", "b"], basePubIds: [], restaurantIds: ["r"] }));
    expect(key).not.toBe(mapSplitListMembershipKey({ venueIds: ["a"], basePubIds: [], restaurantIds: ["r"] }));
  });

  it("never opens the floating List view over the map once the list sits beside it", () => {
    expect(floatingMapListOpen(true, false)).toBe(true);
    expect(floatingMapListOpen(true, true)).toBe(false);
    expect(floatingMapListOpen(false, false)).toBe(false);
  });

  it("puts the list beside the map only at split width while the map can draw", () => {
    expect(splitListShown(true, false, false)).toBe(true);
    expect(splitListShown(false, false, false)).toBe(false);
    expect(splitListShown(true, true, false)).toBe(false);
    expect(splitListShown(true, false, true)).toBe(false);
  });
});

describe("a row's price is the venue sheet's own reading", () => {
  it("prints the peek chip's figure for a pub the sheet has read, with no source or read day", () => {
    const pub = venue({
      id: "venue-listed",
      cheapestPrice: 5.2,
      prices: [listedRow(5.2, "2026-10-12T10:00:00.000Z")] as Venue["prices"],
    });
    const chip = peekPriceChip(venuePriceLane(pub, null, null), {});
    const price = mapSplitListPrice(pub, undefined);
    expect(price.figure).toBe(chip?.figure);
    expect(price.caption).toBe("");
    expect(price.observed).toBe(true);
    expect(price.rankGbp).toBe(5.2);
  });

  it.each([
    ["a named publisher", { priceSource: "Pint Prices", priceObservedAt: "2026-10-20" }],
    ["no named publisher", {}],
  ])("prints a slim pin's figure alone when the index holds %s", (_name, evidence) => {
    const price = mapSplitListPrice(venue({ id: "venue-slim", cheapestPrice: 4.85, ...evidence }), undefined);
    expect(price.figure).toBe("£4.85");
    expect(price.caption).toBe("");
  });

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

  it("says when the map holds no price at all", () => {
    const price = mapSplitListPrice(venue({ id: "venue-none" }), undefined);
    expect(price).toMatchObject({ figure: null, caption: MAP_SPLIT_LIST_NO_PRICE, rankGbp: null });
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

describe("the list's order", () => {
  const cheap = venue({ id: "cheap", name: "Cheap Arms", cheapestPrice: 4.1, longitude: -0.1, priceSource: "Pub menu", priceObservedAt: "2026-07-01" });
  const dear = venue({ id: "dear", name: "Dear Tavern", cheapestPrice: 6.9, longitude: -0.1301, priceSource: "Pub menu", priceObservedAt: "2026-07-01" });
  const unpriced = venue({ id: "unpriced", name: "Quiet House", longitude: -0.1302 });

  it("puts the cheapest painted figure first and the unpriced after, nearest first", () => {
    const groups = buildMapSplitListGroups(input({ venues: [unpriced, dear, cheap] }));
    expect(groups.venues.map((row) => row.id)).toEqual(["cheap", "dear", "unpriced"]);
  });

  it("keeps a figure the map cannot rank ahead of a venue with no price at all", () => {
    // A report waiting for a second drinker prints a figure but may not lead
    // the cheapest order, so it follows the ranked rows. A nearer venue the
    // map cannot price at all must not jump ahead of that figure.
    const signal = {
      hasPintDrops: true,
      latestContributorPrice: null,
      provisionalContributorPrice: 3.9,
      provisionalContributorAt: Date.parse("2026-10-30T20:00:00.000Z"),
      pintTrust: "logged-once",
    } as VenueSignal;
    const once = venue({ id: "once", name: "Logged Once", cheapestPrice: 5.5, longitude: -0.2 });
    const none = venue({ id: "none", name: "No Price", longitude: -0.1301 });
    const groups = buildMapSplitListGroups(
      input({ venues: [none, once], venueSignals: new Map([["once", signal]]) }),
    );
    expect(groups.venues.map((row) => row.id)).toEqual(["once", "none"]);
  });

  it("orders by distance alone when asked for the nearest", () => {
    const groups = buildMapSplitListGroups(input({ venues: [cheap, dear, unpriced], sort: "nearest" }));
    expect(groups.venues.map((row) => row.id)).toEqual(["dear", "unpriced", "cheap"]);
  });

  it("measures from the reader when the map knows where they are, and gives a walk only then", () => {
    const reader = { lng: -0.1, lat: 51.513 };
    const groups = buildMapSplitListGroups(input({ venues: [dear, cheap], sort: "nearest", reader }));
    expect(groups.venues.map((row) => row.id)).toEqual(["cheap", "dear"]);
    expect(groups.venues[0]?.walkMinutes).toBe(1);
    // About 2 km away: a walk past the peek's ceiling is not offered as one.
    const far = buildMapSplitListGroups(
      input({ venues: [venue({ id: "far", longitude: -0.4 })], reader }),
    );
    expect(far.venues[0]?.walkMinutes).toBeNull();
    expect(buildMapSplitListGroups(input({ venues: [cheap] })).venues[0]?.walkMinutes).toBeNull();
  });

  it("orders cheaper pubs first or nearer pubs first when the reader changes the sort", () => {
    const rows = buildMapSplitListGroups(input({ venues: [dear, cheap], reader: { lng: dear.longitude, lat: dear.latitude } })).venues;
    expect(sortMapSplitListRows(rows, "cheapest").map((row) => row.id)).toEqual(["cheap", "dear"]);
    expect(sortMapSplitListRows(rows, "nearest").map((row) => row.id)).toEqual(["dear", "cheap"]);
  });

  it("lists the unpriced pubs and restaurants after the venues, nearest first", () => {
    const pub = (id: string, lng: number): UkBasePub => ({ id, name: `Base ${id}`, lng, lat: 51.513 } as UkBasePub);
    const groups = buildMapSplitListGroups(
      input({
        venues: [cheap],
        basePubs: [
          { id: "b-far", name: "Base far", priceLabel: "Other pub", pub: pub("b-far", -0.2) },
          { id: "b-near", name: "Base near", priceLabel: "Other pub", pub: pub("b-near", -0.131) },
        ],
        restaurants: [
          { id: "r1", name: "Kitchen", priceLabel: "Restaurant · no listed price", lng: -0.13, lat: 51.513 },
        ],
      }),
    );
    expect(groups.basePubs.map((row) => row.id)).toEqual(["b-near", "b-far"]);
    expect(groups.basePubs[0]).toMatchObject({ group: "base", price: null, unpricedLabel: "Other pub" });
    expect(groups.restaurants[0]).toMatchObject({ group: "restaurant", lng: -0.13 });
    expect(groups.total).toBe(4);
  });

  it("keeps the restaurants the Food view draws while it hides pubs with only a pint estimate", () => {
    const groups = buildMapSplitListGroups(input({
      venues: [],
      lensNoun: "Food",
      basePubs: [{ id: "b1", name: "Base pub", priceLabel: "£4.50", rankGbp: null, pub: { id: "b1", name: "Base pub", lng: -0.13, lat: 51.513 } as UkBasePub }],
      restaurants: [{ id: "r1", name: "Kitchen", priceLabel: "Restaurant · no listed price", lng: -0.13, lat: 51.513 }],
    }));
    expect(groups.basePubs).toEqual([]);
    expect(groups.restaurants.map((row) => row.name)).toEqual(["Kitchen"]);
  });

  it("draws a page at a time and says how many more there are", () => {
    const venues = Array.from({ length: 5 }, (_, index) => venue({ id: `v${index}`, cheapestPrice: 4 + index }));
    const groups = buildMapSplitListGroups(
      input({
        venues,
        restaurants: [{ id: "r1", name: "Kitchen", priceLabel: "Restaurant · no listed price", lng: -0.13, lat: 51.513 }],
      }),
    );
    const first = pageMapSplitListGroups(groups, 3);
    expect(first.venues.map((row) => row.id)).toEqual(["v0", "v1", "v2"]);
    expect(first.restaurants).toEqual([]);
    expect(first).toMatchObject({ shown: 3, more: 3, total: 6 });
    const all = pageMapSplitListGroups(groups, 40);
    expect(all).toMatchObject({ shown: 6, more: 0 });
    expect(all.restaurants.map((row) => row.id)).toEqual(["r1"]);
  });
});

describe("the facts a row stands behind", () => {
  it("names the area and the first feature the map's own filters would keep the pub for", () => {
    const pub = venue({
      id: "venue-garden",
      locality: "Soho",
      filterHints: {
        searchText: "",
        amenities: { food: false, cocktails: false, beerGarden: true, nonAlcoholic: false },
        curation: { nearWater: false, hasStory: false },
        canonical: true,
        beerGardenSource: [true, "OpenStreetMap", "2026-01-01T00:00:00.000Z"],
      },
    });
    expect(mapSplitListFacts(pub)).toEqual(["Soho", "Beer garden"]);
  });

  it("says what a place is when it is not a pub, and never more than two facts", () => {
    expect(mapSplitListFacts(venue({ id: "venue-bar", kind: "bar", locality: "Soho" }))).toEqual(["Bar", "Soho"]);
    expect(mapSplitListFacts(venue({ id: "venue-plain", primaryBorough: "" }))).toEqual([]);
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

  it("answers no drawer edge where there is no document", () => {
    expect(restingRightDrawerLeft(undefined)).toBeNull();
  });
});
