import { describe, expect, it } from "vitest";

import {
  createMemberStabilizer,
  filterMapVenues,
  mapFiltersSuspendUkBasePubs,
  withForcedVenue,
} from "@/lib/filterMapVenues";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useMapQueryResults } from "@/components/map/pubmap/useMapQueryResults";
import { pintCapMatchLines, pintCapMatches, settledPintCapMatches, type PintCapMatches } from "@/lib/pintCapMatches";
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
  it("keeps slim scraped pubs visible even when canonicalOnly is on", () => {
    const filters = { ...initialFilters, canonicalOnly: true };
    const result = filterMapVenues([slimPin()], filters, () => false);
    expect(result).toHaveLength(1);
    expect(result[0]?.id).toBe("venue-scraped");
  });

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

    it("draws the base layer unchanged with no accessibility filter", () => {
      expect(mapFiltersSuspendUkBasePubs(initialFilters)).toBe(false);
      expect(drawnBasePubIds(initialFilters)).toEqual(["venue-uk-n3"]);
    });
  });

  it("draws a pub the drink lens holds a listed price for, even with no slim hint for that drink", () => {
    const wine = { ...initialFilters, drinkCategory: "wine" };
    // slimPin's hints name gin only: the listed wine bundle never fed them.
    expect(filterMapVenues([slimPin()], wine, () => false)).toEqual([]);
    expect(
      filterMapVenues([slimPin()], wine, () => false, () => "unknown", null, new Set(["venue-scraped"])),
    ).toEqual([slimPin()]);
    // A listed price is category evidence only: the query still narrows.
    expect(
      filterMapVenues([slimPin()], { ...wine, query: "zzzz-no-match" }, () => false, () => "unknown", null, new Set(["venue-scraped"])),
    ).toEqual([]);
  });

  it("still respects price query on slim pins", () => {
    const filters = { ...initialFilters, query: "zzzz-no-match" };
    const result = filterMapVenues([slimPin()], filters, () => false);
    expect(result).toHaveLength(0);
  });

  it("reads a drink word or a price cap as a view, never as a name that empties the map", () => {
    const ale = slimPin({ id: "ale", name: "The Ale House", filterHints: { ...slimPin().filterHints!, searchText: "the ale house" } });
    const hits = (query: string) => filterMapVenues([slimPin(), ale], { ...initialFilters, query }, () => false).map((venue) => venue.id);
    expect(hits("guinness under £5")).toEqual(["venue-scraped", "ale"]);
    expect(hits("wine mayflower")).toEqual(["venue-scraped"]);
    expect(hits("the ale house")).toEqual(["ale"]);
    expect(hits("wine nomatch")).toEqual([]);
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

    it("keeps a pub with no recorded price, and counts it apart from the priced matches", () => {
      const shown = filterMapVenues([under, atCap, over, unknown, bar], capped, () => false);
      expect(shown.map((venue) => venue.id).sort()).toEqual(["bar-anchor", "pub-at-cap", "pub-under", "pub-unknown"]);
      expect(pintCapMatches(shown, capped.maxPrice)).toEqual({ cap: 6, priced: 2, unknown: 1 });
    });

    it("keeps map authority when only the venue record carries a contributor price", () => {
      const lowReport = { ...priced("published-eight", 8), latestContributorPrice: 4, latestContributorAt: new Date().toISOString() };
      const highReport = { ...priced("published-five", 5), latestContributorPrice: 9, latestContributorAt: new Date().toISOString() };
      expect(filterMapVenues([lowReport, highReport], capped, () => false).map((venue) => venue.id)).toEqual([highReport.id]);
      expect(pintCapMatches([lowReport, highReport], capped.maxPrice)).toEqual({ cap: 6, priced: 1, unknown: 0 });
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

    it("never counts a pub over the cap as a match, even when a selection forces it onto the map", () => {
      expect(pintCapMatches([under, over, unknown], 6)).toEqual({ cap: 6, priced: 1, unknown: 1 });
    });

    it.each([[6.5, "£6.50"], [9.5, "£9.50"], [4.5, "£4.50"]] as const)("prints the applied £%s cap rather than a nearby preset", (cap, figure) => {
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

    it("counts the admitted search results, not the context pins around them", () => {
      const searched = priced("pub-searched", 4.5);
      const hiddenByKind = priced("pub-hidden-by-kind", 5);
      const canvasVenues = [searched, under, atCap, unknown, over];
      let matched: PintCapMatches | null = null;
      function Probe() {
        matched = useMapQueryResults({ canvasVenues, filteredVenues: [searched, hiddenByKind], maxPrice: 6, settled: true, failed: false }).pintCapMatched;
        return null;
      }
      renderToStaticMarkup(createElement(Probe));
      expect(matched).toEqual({ cap: 6, priced: 1, unknown: 0 });
    });

    it("has nothing to say and excludes no price when no cap is on", () => {
      const high = priced("pub-no-cap-high", 12);
      for (const maxPrice of [initialFilters.maxPrice, Number.POSITIVE_INFINITY]) {
        expect(pintCapMatches([under, unknown], maxPrice)).toBeNull();
        expect(filterMapVenues([high], { ...initialFilters, maxPrice }, () => false)).toEqual([high]);
      }
      expect(pintCapMatches([under, unknown, high], 11)).toEqual({ cap: 11, priced: 1, unknown: 1 });
      expect(filterMapVenues([high], { ...initialFilters, maxPrice: 11 }, () => false)).toEqual([]);
    });
  });

  it("applies food and cocktail filters from slim venue hints", () => {
    const bar = slimPin({
      id: "bar-cocktails",
      kind: "bar",
      filterHints: {
        ...slimPin().filterHints!,
        amenities: {
          ...slimPin().filterHints!.amenities,
          food: false,
          cocktails: true,
        },
      },
    });
    const food = slimPin({
      id: "food-late",
      kind: "food",
      filterHints: {
        ...slimPin().filterHints!,
        amenities: {
          ...slimPin().filterHints!.amenities,
          food: true,
          cocktails: false,
        },
      },
    });

    expect(
      filterMapVenues(
        [bar, food],
        { ...initialFilters, requireCocktails: true },
        () => false,
      ),
    ).toEqual([bar]);
    expect(
      filterMapVenues(
        [bar, food],
        { ...initialFilters, requireFood: true },
        () => false,
      ),
    ).toEqual([food]);
  });

  it("keeps Pint Drops filtering pub-only even with a stale non-pub signal", () => {
    const legacyPub = slimPin({ id: "legacy-pub" });
    const explicitPub = slimPin({ id: "explicit-pub", kind: "pub" });
    const bar = slimPin({ id: "bar-with-stale-drop", kind: "bar" });
    const food = slimPin({ id: "food-with-stale-drop", kind: "food" });

    expect(
      filterMapVenues(
        [legacyPub, explicitPub, bar, food],
        { ...initialFilters, requirePintDrops: true },
        () => true,
      ),
    ).toEqual([legacyPub, explicitPub]);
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
    const matchesSubtype = (drinkSubtype: string) =>
      filterMapVenues(
        [composite, separateRows, genuine],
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

  it("does not duplicate an already-visible venue", () => {
    const venue = slimPin();
    const byId = new Map([[venue.id, venue]]);
    const out = withForcedVenue([venue], byId, venue.id);
    expect(out).toHaveLength(1);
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

  it("copies rather than mutates when it does append a forced venue", () => {
    const visible = slimPin();
    const forced = slimPin({ id: "venue-force" });
    const byId = new Map([[forced.id, forced]]);
    const filtered = [visible];
    const out = withForcedVenue(filtered, byId, forced.id);
    expect(out).not.toBe(filtered);
    expect(filtered).toHaveLength(1);
    expect(out.map((v) => v.id)).toEqual([visible.id, forced.id]);
  });
});

// A sheet's own reads rebuild the venue signals, the pipeline re-runs, and it
// almost always lets through the same pins: the suggested crawl and the canvas
// pin rebuild must not re-run for that (map-selection-inp).
describe("createMemberStabilizer", () => {
  it("hands back the held list while the members and their order are the same", () => {
    const stable = createMemberStabilizer<Venue>();
    const a = slimPin({ id: "venue-a" });
    const b = slimPin({ id: "venue-b" });
    const first = stable([a, b]);
    expect(stable([a, b])).toBe(first);
    expect(stable([...first])).toBe(first);
  });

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

  it("keeps each list's own history", () => {
    const one = createMemberStabilizer<Venue>();
    const two = createMemberStabilizer<Venue>();
    const a = slimPin({ id: "venue-a" });
    const held = one([a]);
    const other = [a];
    expect(two(other)).toBe(other);
    expect(one([a])).toBe(held);
  });
});
