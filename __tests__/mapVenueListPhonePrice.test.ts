import { describe, it, expect } from "vitest";
import { comparablePintAlternative } from "@/lib/comparableVenuePint";
import { buildMapVenueListModel, mapVenueListCheapest } from "@/lib/mapVenueList";
import { buildPhoneMapVenueListModel } from "@/lib/mapPhoneVenueList";
import { buildMapRecoveryModel, mapRecoveryView } from "@/lib/mapRecovery";
import { drinkListOptionsFor, usesDrinkPriceList } from "@/lib/mapDrinkList";
import { pubsToGeoJSON } from "@/components/map/canvas/geojson";
import { zoneEstimatePinStandings } from "@/lib/zonePriceEstimate";
import type { Venue } from "@/lib/venues";

const RECENT_READ = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);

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

describe("phone list price evidence", () => {
  it("keeps an unpriced cocktail list when no venue has a cocktail price", () => {
    const model = buildPhoneMapVenueListModel([venue({ id: "unknown" })], null, undefined, new Map(), "cocktail", "ready", "nearest", null, null, undefined, { maxDrinkPence: 500, noun: "cocktail", status: "ready" });
    expect(model.rows.map((row) => row.id)).toEqual(["unknown"]);
    expect(model.drinkList).toBe(false);
  });
  it("limits recovery prices to the selected area and drink budget", () => {
    const pubs = [venue({ id: "near", cheapestPrice: 4 }), venue({ id: "far", longitude: -0.3, cheapestPrice: 2 })];
    const prices = new Map(pubs.map((pub) => [pub.id, { venueId: pub.id, category: "wine" as const, categoryLabel: "Wine", priceGbp: 5, source: "community" as const }]));
    const input: Parameters<typeof buildPhoneMapVenueListModel> = [pubs, [-0.12, 51.5], undefined, prices, "wine", "ready", "nearest", null, null, undefined, { maxDrinkPence: 500, noun: "wine", status: "ready" }];
    const model = buildMapRecoveryModel(input, [-0.12, 51.5]);
    expect(model.rows.map((row) => row.id)).toEqual(["near"]);
    expect(model.rows[0]?.priceEvidence?.priceLabel).toBe("Wine · £5.00");
    expect(buildMapRecoveryModel(input, [-0.3, 51.5]).rows.map((row) => row.id)).toEqual(["far"]);
    const lowerBudget: typeof input = [...input];
    lowerBudget[10] = { maxDrinkPence: 499, noun: "wine", status: "ready" };
    expect(buildMapRecoveryModel(lowerBudget, [-0.12, 51.5]).rows).toEqual([]);
    expect(buildMapRecoveryModel([pubs, [-0.12, 51.5], undefined, new Map(), "wine", "ready", "nearest", null, null, undefined, { maxDrinkPence: null, noun: "wine", status: "ready" }], [-0.12, 51.5]).rows).toEqual([]);
  });
  it("finds priced venues beyond the first six unpriced neighbours", () => {
    const pubs = Array.from({ length: 7 }, (_, i) => venue({ id: `unpriced-${i}` }));
    pubs.push(venue({ id: "priced", latitude: 51.501, cheapestPrice: 5 }));
    const ordinary = buildPhoneMapVenueListModel(pubs, [-0.12, 51.5]);
    expect(ordinary.uncappedPints).toBe(true);
    expect(ordinary.rows).toHaveLength(8);
    const recovery = buildMapRecoveryModel([pubs, [-0.12, 51.5]], [-0.12, 51.5]);
    expect(recovery.rows).toHaveLength(1);
    expect(recovery.rows[0]).toMatchObject({ id: "priced", priceEvidence: { priceGbp: 5, priceLabel: "£5.00" } });
    const cheapest = buildMapRecoveryModel([pubs, [-0.12, 51.5], undefined, null, "this view", "ready", "cheapest"], [-0.12, 51.5]);
    expect(cheapest.rows[0]).toMatchObject({ id: "priced", rankGbp: 5 });
  });
  it("omits non-pint anchors from recovery while retaining ordinary list prices", () => {
    const steak = venue({ id: "steak", kind: "restaurant", cheapestPrice: 45, anchorLabel: "Rib-eye", anchorObservedAt: RECENT_READ, anchorSourceUrl: "https://example.com/menu" });
    const pint = venue({ id: "pint", kind: "pub", latitude: 51.501, cheapestPrice: 5 });
    const input: Parameters<typeof buildPhoneMapVenueListModel> = [[steak, pint], [-0.12, 51.5]];
    expect(buildPhoneMapVenueListModel(...input).rows.map((row) => row.id)).toEqual(["steak", "pint"]);
    expect(buildMapRecoveryModel(input, [-0.12, 51.5]).rows.map((row) => row.id)).toEqual(["pint"]);
  });
  it("retains a loaded location and discards it when the city changes", () => {
    const state = { nearby: { location: { lat: 52, lng: -1 } }, nearbyRead: { city: "london" as const, lat: 52, lng: -1 }, cityId: "london" as const, focus: null, settled: { center: [-0.12, 51.5] as [number, number], zoom: 12 }, settledCityId: "london" as const, opening: { center: [-2.24, 53.48] as [number, number], zoom: 12 } };
    expect(mapRecoveryView(state)).toMatchObject({ center: [-1, 52], centerLabel: "your location" });
    expect(mapRecoveryView({ ...state, cityId: "manchester" })).toMatchObject({ center: [-2.24, 53.48], centerLabel: "the map centre" });
  });
  const phoneRow = (...input: Parameters<typeof buildPhoneMapVenueListModel>) => buildPhoneMapVenueListModel(...input).rows[0];
  it("limits drink lists to priced venues within budget and keeps Wine selected when the budget clears", () => {
    const venues = [venue({ id: "at-cap" }), venue({ id: "over-cap" }), venue({ id: "unknown" })];
    const prices = new Map([
      [venues[0]!.id, { venueId: venues[0]!.id, category: "wine" as const, categoryLabel: "Wine", priceGbp: 5, source: "community" as const }],
      [venues[1]!.id, { venueId: venues[1]!.id, category: "wine" as const, categoryLabel: "Wine", priceGbp: 5.01, source: "community" as const }],
    ]);
    const build = (maxDrinkPence: number | null) => buildPhoneMapVenueListModel(
      venues, null, undefined, prices, "wine", "ready", "nearest", null, null, undefined,
      { maxDrinkPence, noun: "wine", status: "ready" },
    );
    expect(usesDrinkPriceList("wine", "all")).toBe(true);
    expect(build(500).rows.map((row) => row.id)).toEqual(["at-cap"]);
    expect(build(null).rows.map((row) => row.id)).toEqual(["at-cap", "over-cap"]);
    expect(build(null).drinkList).toBe(true);
    const empty = buildPhoneMapVenueListModel(
      [venues[2]!], null, undefined, prices, "wine", "ready", "nearest", null, null, undefined,
      { maxDrinkPence: 500, noun: "wine", status: "ready" },
    );
    expect(empty.emptyMessage).toBe("No wine prices in view.");
  });
  it("keeps unpriced pubs in the uncapped pint list", () => {
    const options = drinkListOptionsFor("beer", "all", null, "pint", "ready");
    expect(options).toBeUndefined();
    const pubs = [venue({ id: "unpriced" }), venue({ id: "priced", cheapestPrice: 4.2 })];
    const model = buildPhoneMapVenueListModel(pubs, null, undefined, null, "pint", "ready", "cheapest", null, null, undefined, options);
    expect(model.rows.map((row) => row.id)).toEqual(["priced", "unpriced"]);
    expect(drinkListOptionsFor("beer", "all", 400, "pint", "ready")).toBeDefined();
  });
  it.each(["wine", "cocktail", "coffee", "alcohol-free"] as const)("uses drink-priced rows for the %s lane", (lane) => {
    expect(usesDrinkPriceList(lane, "all", null)).toBe(true);
  });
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
    expect(mapVenueListCheapest(venues)).toMatchObject({ venue: { id: "pint" }, priceGbp: 5 });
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
    expect(mapVenueListCheapest(venues, null, signals)).toMatchObject({ venue: { id: "bar" }, priceGbp: 5 });
  });
  it("ranks a listed pint using its own price despite a half-pint anchor", () => {
    const bar = { ...venue({ id: "bar-listed", kind: "bar", cheapestPrice: 3.4, anchorLabel: "Half pint lager", anchorObservedAt: "2026-11-20", anchorSourceUrl: "https://example.com/menu" }), bundlePrices: { listed: { priceGbp: 4, sourceUrl: "https://example.com/menu", publisher: "Pub menu", observedAt: RECENT_READ } } };
    const other = venue({ id: "other-pint", cheapestPrice: 5 });
    const venues = [other, bar];
    expect(buildPhoneMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["bar-listed", "other-pint"]);
    expect(buildMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["bar-listed", "other-pint"]);
    expect(mapVenueListCheapest(venues)).toMatchObject({ venue: { id: "bar-listed" }, priceGbp: 4 });
  });
  it.each([
    { servingSize: "half pint", drinkLabel: "Lager" },
    { servingSize: undefined, drinkLabel: "Lager 330ml" },
  ])("does not rank a listed non-pint as a cheapest pint: %o", (serving) => {
    const half = { ...venue({ id: "listed-half", cheapestPrice: 3, measure: "half", prices: [] }), bundlePrices: { listed: {
      priceGbp: 3, sourceUrl: "https://example.com/menu", publisher: "Pub menu", observedAt: RECENT_READ, ...serving,
    } } };
    const pint = venue({ id: "pint", cheapestPrice: 5 });
    const venues = [half, pint];
    expect(buildPhoneMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["pint", "listed-half"]);
    expect(buildMapVenueListModel(venues, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["pint", "listed-half"]);
    expect(mapVenueListCheapest(venues)).toMatchObject({ venue: { id: "pint" }, priceGbp: 5 });
  });
  it("keeps a separately sourced pint at the same price as a listed half", () => {
    const pub = { ...venue({ id: "same-price", cheapestPrice: 3, prices: [] }), sourcedPrice: { provenance: "sourced" as const, sourceLabel: "Pub menu", sourceUrl: "https://example.com/menu", observedAt: RECENT_READ }, bundlePrices: { listed: { priceGbp: 3, servingSize: "half pint", sourceUrl: "https://example.com/half" } } };
    expect(comparablePintAlternative(pub, null)).toBe(3);
    expect(buildMapVenueListModel([pub], null).rows[0]?.priceLabel).toBe("£3.00");
    expect(phoneRow([pub], null)?.priceEvidence?.priceLabel).toBe("£3.00");
  });
  it.each([3, 5])("keeps a £%s lager with unstated serving beside a half stout from the same menu", (price) => {
    const pub = { ...venue({ id: "same-menu", cheapestPrice: price, cheapestPint: "Lager", priceSource: "Pub menu", prices: [] }), bundlePrices: { listed: { priceGbp: 3, drinkLabel: "Stout", servingSize: "half pint", sourceUrl: "https://example.com/menu", publisher: "Pub menu", observedAt: "2025-01-01" } } };
    expect(comparablePintAlternative(pub, null)).toBe(price);
    expect(buildMapVenueListModel([pub], null).rows[0]?.priceLabel).toBe(`£${price}.00`);
    expect(phoneRow([pub], null)?.priceEvidence?.priceLabel).toBe(`£${price}.00`);
    for (const pint_name of ["Stout", "Lager"]) {
      const withHalfRow = { ...pub, prices: [{ price_gbp: 3, pint_name, measure: "half", pub_url: "https://example.com/menu" }] } as unknown as Venue;
      expect(comparablePintAlternative(withHalfRow)).toBe(price);
      expect(buildMapVenueListModel([withHalfRow], null).rows[0]?.priceLabel).toBe(`£${price}.00`);
    }
  });
  it("shows a comparable pint instead of a listed half on both list models", () => {
    const half = { ...venue({ id: "half-with-pint", cheapestPrice: 5, priceSource: "Pub menu", prices: [] }), bundlePrices: { listed: { priceGbp: 3, servingSize: "half pint", sourceUrl: "https://example.com/menu" } } };
    expect(buildMapVenueListModel([half], null).rows[0]?.priceLabel).toBe("£5.00");
    expect(phoneRow([half], null)?.priceEvidence?.priceLabel).toBe("£5.00");
    expect(buildPhoneMapVenueListModel([half], null, undefined, null, "this view", "ready", "nearest", null, null, 6, { noun: "pint", status: "ready", maxDrinkPence: 600 }).rows).toEqual([]);
    const noPint = { ...half, cheapestPrice: null };
    expect(buildMapVenueListModel([noPint], null).rows[0]?.priceLabel).not.toContain("£3.00");
    expect(phoneRow([noPint], null)?.priceEvidence).toBeNull();
  });
  it("does not attach an anchor to an old listed price", () => {
    const bar = { ...venue({ id: "old", kind: "bar", cheapestPrice: null, anchorLabel: "Half pint lager", anchorObservedAt: RECENT_READ, anchorSourceUrl: "https://example.com/menu" }), bundlePrices: { listed: {
      priceGbp: 4, sourceUrl: "https://example.com/menu", observedAt: "2020-01-01", servingSize: "pint",
    } } };
    expect(phoneRow([bar], null)?.priceEvidence).toEqual({ priceGbp: 4, priceLabel: "£4.00" });
    expect(buildMapVenueListModel([bar], null).rows[0]).toMatchObject({ priceLabel: "£4.00", anchor: null });
    expect(mapVenueListCheapest([bar])).toMatchObject({ venue: { id: "old" }, priceGbp: 4 });
  });
  it("ranks old prices by the selected price's serving", () => {
    const sourced = { ...venue({ id: "sourced-old", cheapestPrice: 5 }), sourcedPrice: {
      provenance: "sourced" as const, sourceLabel: "Pub menu", sourceUrl: "https://example.com/menu", observedAt: "2020-01-01",
    }, bundlePrices: { listed: { priceGbp: 3, sourceUrl: "https://example.com/menu", observedAt: "2020-01-01", servingSize: "half pint" } } };
    const half = { ...venue({ id: "bundle-half", cheapestPrice: null }), bundlePrices: { listed: {
      priceGbp: 3, sourceUrl: "https://example.com/menu", observedAt: "2020-01-01", servingSize: "half pint",
    } } };
    const other = venue({ id: "other", cheapestPrice: 6 });
    const pubs = [half, other, sourced];
    expect(buildPhoneMapVenueListModel(pubs, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["sourced-old", "other", "bundle-half"]);
    expect(buildMapVenueListModel(pubs, null, undefined, null, "this view", "ready", "cheapest").rows.map(row => row.id)).toEqual(["sourced-old", "other", "bundle-half"]);
    expect(mapVenueListCheapest(pubs)).toMatchObject({ venue: { id: "sourced-old" }, priceGbp: 5 });
  });
  it("orders phone prices by the figure shown", () => {
    const pubs = [venue({ id: "undated", cheapestPrice: 2, prices: [], priceObservedAt: undefined }), venue({ id: "near", cheapestPrice: 5, prices: [] }),
      venue({ id: "far", cheapestPrice: 5, prices: [], longitude: -0.2 }), venue({ id: "cheaper", cheapestPrice: 4, prices: [], longitude: -0.3 })];
    const ids = (sortMode: "nearest" | "cheapest") => buildPhoneMapVenueListModel(pubs, [-0.12, 51.5], undefined, null, "this view", "ready", sortMode).rows.map((row) => row.id);
    expect(ids("cheapest")).toEqual(["undated", "cheaper", "near", "far"]);
    expect(ids("nearest")).toEqual(["undated", "near", "far", "cheaper"]);
  });
  it("shows estimates after recorded prices on phone and desktop", () => {
    const pubs = [venue({ id: "listed", cheapestPrice: 5 }),
      venue({ id: "estimate", cheapestPrice: null, zone: 1, publicPricePresence: "absent", hasRecordedPrice: false }),
      venue({ id: "undated", cheapestPrice: 2, priceObservedAt: undefined })];
    const zoneIndex = { rows: [{ zone: 1 as const, medianGbp: 4.5, pricedCount: 50, enough: true }],
      ranked: [], dearest: null, cheapest: null, taxGbp: null, computedAt: "2026-11-10T00:00:00Z" };
    const model = buildPhoneMapVenueListModel(pubs, null, 3, null, "this view", "ready", "cheapest", null, zoneIndex);
    expect(model.rows.map((row) => [row.id, row.priceEvidence?.priceLabel])).toEqual([
      ["undated", "£2.00"], ["listed", "£5.00"], ["estimate", "£4.50"],
    ]);
    expect(model.truncated).toBe(false);
    const desktop = buildMapVenueListModel(pubs, null, 3, null, "this view", "ready", "cheapest", null, zoneIndex);
    expect(desktop.rows.map((row) => [row.id, row.priceLabel])).toEqual([
      ["undated", "£2.00"], ["listed", "£5.00"], ["estimate", "£4.50"],
    ]);
    expect(mapVenueListCheapest(pubs, null, null, zoneIndex)).toEqual({ venue: pubs[2], priceGbp: 2 });
    expect(mapVenueListCheapest(pubs.slice(0, 2), null, null, zoneIndex)).toEqual({ venue: pubs[0], priceGbp: 5 });
  });
  it.each([
    { lane: "listed", pub: venue({ id: "listed", cheapestPrice: 6.45, prices: [] }), figure: "£6.45" },
    { lane: "recorded years ago", pub: venue({ id: "old-record", cheapestPrice: 5.2, prices: [], priceObservedAt: "2023-01-10" }), figure: "£5.20" },
    { lane: "bundle listed", pub: { ...venue({ id: "bundle-listed", prices: [] }), bundlePrices: { listed: {
      priceGbp: 6.45, sourceUrl: "https://example.com/menu", publisher: "Pub menu", observedAt: RECENT_READ,
    } } }, figure: "£6.45" },
    { lane: "bundle listed years ago", pub: { ...venue({ id: "bundle-old", prices: [] }), bundlePrices: { listed: {
      priceGbp: 4.1, sourceUrl: "https://example.com/menu", publisher: "Pub menu", observedAt: "2020-01-01",
    } } }, figure: "£4.10" },
    { lane: "estimate", pub: venue({ id: "estimate", cheapestPrice: null, prices: [], zone: 1, publicPricePresence: "absent", hasRecordedPrice: false }), figure: "£4.50" },
  ])("prints the pin's figure and band on the phone and desktop rows for a $lane price", ({ pub, figure }) => {
    const zoneIndex = { rows: [{ zone: 1 as const, medianGbp: 4.5, pricedCount: 50, enough: true }],
      ranked: [], dearest: null, cheapest: null, taxGbp: null, computedAt: "2026-11-10T00:00:00Z" };
    const [pin] = pubsToGeoJSON([{ ...pub, amenities: {} } as Venue], new Map(), null, null, null, null, null, zoneEstimatePinStandings([pub], new Map(), zoneIndex)).features;
    const args: Parameters<typeof buildMapVenueListModel> = [[pub], null, undefined, null, "this view", "ready", "nearest", null, zoneIndex];
    expect(pin?.properties?.priceLabel).toBe(figure);
    expect(buildMapVenueListModel(...args).rows[0]?.priceLabel).toBe(figure);
    expect(buildMapVenueListModel(...args).rows[0]?.priceBand ?? null).toBe(["cheap", "average", "expensive"][pin?.properties?.bucket] ?? null);
    expect(phoneRow(...args)?.priceEvidence?.priceLabel).toBe(figure);
  });
});
