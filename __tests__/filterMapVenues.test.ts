import { describe, expect, it } from "vitest";

import {
  createMemberStabilizer,
  filterMapVenues,
  mapFiltersSuspendUkBasePubs,
  withForcedVenue,
} from "@/lib/filterMapVenues";
import { pintCapMatchLines, pintCapMatches, settledPintCapMatches, venuesWithinPintCap } from "@/lib/pintCapMatches";
import { ukBasePubsForDrawableVenues, type UkBasePub } from "@/lib/ukBasePubs";
import { initialFilters } from "@/components/map/ControlRail";
import type { Venue } from "@/lib/venues";
import { buildDrinkHints } from "@/scripts/build_slim_index.mjs";
import { defined } from "@/__tests__/helpers/defined";

function slimPin(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "venue-scraped",
    name: "The Mayflower",
    address: "Rotherhithe",
    latitude: 51.5,
    longitude: -0.05,
    primaryBorough: "Southwark",
    visibleBoroughs: [],
    prices: [],
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
    hasStory: true,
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
    sourceDatasets: ["london_chain_gazetteer_seed"],
    curation: {},
    filterHints: {
      searchText: "the mayflower",
      amenities: {
        food: true,
        cocktails: false,
        beerGarden: false,
        liveSports: false,
        nonAlcoholic: false,
      },
      curation: { nearWater: true, hasStory: true },
      canonical: false,
      scraped: true,
      drinkCategories: ["gin"],
    },
    ...overrides,
  };
}

describe("filterMapVenues", () => {
  it.each([
    ["requireStepFree", "stepFree"],
    ["requireAccessibleToilet", "accessibleToilet"],
    ["requireSeatedService", "seatedService"],
  ] as const)("%s includes only confirmed slim pins", (filter, facet) => {
    const confirmed = slimPin({ id: "confirmed", accessibility: { [facet]: true } });
    const negative = slimPin({ id: "negative", accessibility: { [facet]: false } });
    const unknown = slimPin({ id: "unknown" });
    expect(
      filterMapVenues(
        [confirmed, negative, unknown],
        { ...initialFilters, [filter]: true },
        () => false,
      ),
    ).toEqual([confirmed]);
  });

  describe("London step-free with the UK base layer", () => {
    const confirmed = slimPin({ id: "venue-confirmed", accessibility: { stepFree: true } });
    const unconfirmed = slimPin({ id: "venue-unconfirmed" });
    const basePub = (id: string, curatedVenueId: string): UkBasePub => ({
      id,
      name: id,
      address: "",
      lat: 51.5,
      lng: -0.1,
      curatedVenueId,
      kind: "pub",
    });
    const basePubs = [
      basePub("venue-uk-n1", confirmed.id),
      basePub("venue-uk-n2", unconfirmed.id),
      basePub("venue-uk-n3", ""),
    ];
    const drawnBasePubIds = (filters: typeof initialFilters) => {
      const venues = filterMapVenues([confirmed, unconfirmed], filters, () => false);
      if (mapFiltersSuspendUkBasePubs(filters)) return [];
      return ukBasePubsForDrawableVenues(
        basePubs,
        new Set(venues.map((venue) => venue.id)),
      ).map((pub) => pub.id);
    };

    it.each(["requireStepFree", "requireAccessibleToilet", "requireSeatedService"] as const)(
      "%s draws no base pub, because none has confirmed access",
      (filter) => {
        expect(drawnBasePubIds({ ...initialFilters, [filter]: true })).toEqual([]);
      },
    );
  });

  it("keeps non-pub anchors out of the maximum pint price filter", () => {
    const filters = { ...initialFilters, maxPrice: 8 };
    const bar = slimPin({
      id: "bar-house-cocktail",
      kind: "bar",
      cheapestPrice: 14,
    });
    const pub = slimPin({
      id: "pub-pricey-pint",
      kind: "pub",
      cheapestPrice: 14,
      priceSource: "Pub menu",
      priceObservedAt: "2026-01-01",
    });

    expect(filterMapVenues([bar, pub], filters, () => false)).toEqual([bar]);
  });

  describe("what a pint price cap let through", () => {
    const priced = (id: string, cheapestPrice: number) =>
      slimPin({ id, kind: "pub", cheapestPrice, priceSource: "Pub menu", priceObservedAt: "2026-01-01" });
    const under = priced("pub-under", 5.2);
    const atCap = priced("pub-at-cap", 6);
    const over = priced("pub-over", 6.4);
    const unknown = slimPin({ id: "pub-unknown", kind: "pub" });
    const bar = slimPin({ id: "bar-anchor", kind: "bar", cheapestPrice: 14 });
    const capped = { ...initialFilters, maxPrice: 6 };

    it("offers only priced pubs in Near me under a limit, including a typed £10", () => {
      const high = priced("pub-high", 10.01);
      const atTen = priced("pub-ten", 10);
      const list = [under, atCap, atTen, high, unknown];
      const signals = new Map();
      expect(venuesWithinPintCap(list, 10, signals)).toEqual([under, atCap, atTen]);
      expect(venuesWithinPintCap(list, 5.99, signals)).toEqual([under]);
      expect(venuesWithinPintCap(list, null, signals)).toBe(list);
    });

    it("keeps a pub with no recorded price, and counts it apart from the priced matches", () => {
      const shown = filterMapVenues([under, atCap, over, unknown, bar], capped, () => false);
      expect(shown.map((venue) => venue.id).sort()).toEqual(["bar-anchor", "pub-at-cap", "pub-under", "pub-unknown"]);
      expect(pintCapMatches(shown, capped.maxPrice)).toEqual({ cap: 6, priced: 2, unknown: 1 });
    });

    it("uses the same current contributor evidence for pins, cap counts and list qualification", () => {
      const signals = new Map([
        [under.id, { latestContributorPrice: 9, latestContributorAt: Date.parse("2026-11-14T12:00:00Z") }],
        [over.id, { latestContributorPrice: 4, latestContributorAt: Date.parse("2026-11-14T12:00:00Z") }],
      ]);
      const shown = filterMapVenues([under, over, unknown], capped, () => false, () => "unknown", signals);
      expect(shown.map((venue) => venue.id)).toEqual([over.id, unknown.id]);
      expect(pintCapMatches(shown, 6, signals)).toEqual({ cap: 6, priced: 1, unknown: 1 });
    });

    it("checks the current price and drink label when the same pins stay loaded", () => {
      const pub = { ...under, cheapestPint: "Amstel" };
      const pins = [pub];
      const signals = new Map<string, { latestContributorPrice: number }>();
      const lager = { ...capped, drinkCategory: "beer", drinkSubtype: "beer-lager" };
      const shown = () => filterMapVenues(pins, lager, () => false, undefined, signals);

      expect(shown()).toEqual([pub]);
      signals.set(pub.id, { latestContributorPrice: 7 });
      expect(shown()).toEqual([]);
      signals.clear();
      pub.cheapestPint = "Guinness";
      expect(shown()).toEqual([]);
      pub.cheapestPint = "Amstel";
      expect(shown()).toEqual([pub]);
    });

    it.each([[6.5, "£6.50"], [9.5, "£9.50"], [10, "£10.00"], [4.5, "£4.50"]] as const)("prints the applied £%s cap rather than a nearby preset", (cap, figure) => {
      const matches = defined(pintCapMatches([under, atCap, over, unknown], cap) ?? undefined);
      expect(pintCapMatchLines(matches).priced).toContainEqual({ figure });
    });

    it("makes no zero-match claim while a read is pending or after it failed", () => {
      for (const reads of [{ settled: false, failed: false }, { settled: true, failed: true }, { settled: false, failed: true }]) {
        expect(settledPintCapMatches([], 6, reads)).toBeNull();
        expect(settledPintCapMatches([under, unknown], 6, reads)).toBeNull();
      }
      expect(settledPintCapMatches([], 6, { settled: true, failed: false })).toEqual({ cap: 6, priced: 0, unknown: 0 });
    });
  });

  it("keeps soft-drink menu-item boundaries through slim map filtering", () => {
    const slimSoftDrinkVenue = (id: string, pintNames: string[]) =>
      slimPin({
        id,
        filterHints: {
          ...slimPin().filterHints!,
          ...buildDrinkHints(
            pintNames.map((pint_name) => ({
              pint_name,
              comment: "",
              description: "",
              cocktails: "",
            })),
          ),
        },
      });
    const composite = slimSoftDrinkVenue("composite-cola", [
      "Soft drink Soda, Sprite, Pepsi & Diet Coke",
    ]);
    const separateRows = slimSoftDrinkVenue("separate-colas", [
      "Soft drink Pepsi",
      "Diet Coke",
    ]);
    const genuine = slimSoftDrinkVenue("genuine-diet-pepsi", [
      "Soft drink Pepsi Diet",
    ]);
    const pins = [composite, separateRows, genuine];
    const matchesSubtype = (drinkSubtype: string) =>
      filterMapVenues(
        pins,
        {
          ...initialFilters,
          drinkCategory: "soft-drink",
          drinkSubtype,
        },
        () => false,
      );

    expect(matchesSubtype("soft-drink-diet-pepsi")).toEqual([genuine]);
    expect(matchesSubtype("soft-drink-diet-coke")).toEqual([
      composite,
      separateRows,
    ]);
    // Composite rows remain truthful family hits through Diet Coke; preserving
    // boundaries prevents only the invented Diet Pepsi attribution.
    expect(matchesSubtype("soft-drink-zero-sugar-cola")).toEqual([
      composite,
      separateRows,
      genuine,
    ]);
  });
});

describe("withForcedVenue", () => {
  it("appends a deep-linked venue missing from the filtered set", () => {
    const forced = slimPin({ id: "venue-force", name: "Forced" });
    const byId = new Map([[forced.id, forced]]);
    const out = withForcedVenue([], byId, "venue-force");
    expect(out.map((v) => v.id)).toEqual(["venue-force"]);
  });

  // The canvas rebuilds every pin and re-sends the whole source in a layout
  // effect keyed on this array, so a copy per selection put that rebuild inside
  // the tap's frame: 1040 ms INP on a lab phone (map-p99-vitals-tail).
  it("hands back the SAME array when a selection adds nothing to the canvas", () => {
    const venue = slimPin();
    const other = slimPin({ id: "venue-other" });
    const byId = new Map([
      [venue.id, venue],
      [other.id, other],
    ]);
    const filtered = [venue, other];
    expect(withForcedVenue(filtered, byId, venue.id)).toBe(filtered);
    expect(withForcedVenue(filtered, byId, other.id)).toBe(filtered);
    expect(withForcedVenue(filtered, byId, null)).toBe(filtered);
    expect(withForcedVenue(filtered, byId, "  ")).toBe(filtered);
    expect(withForcedVenue(filtered, byId, "venue-unknown")).toBe(filtered);
  });
});

// A sheet's own reads rebuild the venue signals, the pipeline re-runs, and it
// almost always lets through the same pins: the suggested crawl and the canvas
// pin rebuild must not re-run for that (map-selection-inp).
describe("createMemberStabilizer", () => {
  it("takes the new list when a member, the order or the length changes", () => {
    const stable = createMemberStabilizer<Venue>();
    const a = slimPin({ id: "venue-a" });
    const b = slimPin({ id: "venue-b" });
    stable([a, b]);
    const reordered = [b, a];
    expect(stable(reordered)).toBe(reordered);
    const shorter = [b];
    expect(stable(shorter)).toBe(shorter);
    // Same id, richer object: a hydrated venue is news, so identity is by reference.
    const hydrated = [{ ...b, cheapestPrice: 4.5 }];
    expect(stable(hydrated)).toBe(hydrated);
    expect(stable([hydrated[0]!])).toBe(hydrated);
  });
});
