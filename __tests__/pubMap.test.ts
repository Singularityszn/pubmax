import { describe, it, expect } from "vitest";

import { DRINK_CATEGORIES } from "@/lib/drinks";

import {
  generatedMapDrinkLane,
  buildMapSeed,
  builtStopsNeedingHydration,
  detailStatusFor,
  mapSelectionFrame,
  mapPinFilters,
  restoredSessionFrame,
  type VenueDetailStatus,
  routeDrinkLensCategory,
} from "@/lib/pubMap";
import { initialFilters } from "@/components/map/ControlRail";
import type { Filters, Venue } from "@/lib/venues";

// Reference curated crawl from the default (london) city set — buildMapSeed
// resolves ?crawl= against curatedCrawlByIdForCity for DEFAULT_CITY_ID.

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "v1",
    name: "The Test Arms",
    prices: [],
    ...overrides,
  } as Venue;
}

describe("buildMapSeed", () => {
  it("restores explicit unrefined Beer shared stops without a selected Beer filter", () => {
    const seed = buildMapSeed("?drink=beer&mode=build&pubs=venue-a,venue-b");
    expect(seed.routeMapped).toBe(true);
    expect(seed.filters.drinkCategory).toBe("");
    expect(seed.filters.requireCocktails).toBe(false);
  });
});

describe("curatedCrawlHydrationFromSeed", () => {
  it("curated arrival hydrates the named crawl and maps the route", async () => {
    const { curatedCrawlHydrationFromSeed } = await import("@/lib/mapSeedCrawl");
    const hydration = await curatedCrawlHydrationFromSeed("?crawl=victorian-soho", "london");
    expect(hydration?.crawl.id).toBe("victorian-soho");
    expect(hydration?.crawlId).toBe("victorian-soho");
    expect(hydration?.routeMapped).toBe(true);
  });
});

describe("builtStopsNeedingHydration", () => {
  const onTheMap = new Map<string, Venue>([["v1", makeVenue()]]);
  const none = new Set<string>();

  it("asks only for the stops the settled pack does not carry", () => {
    expect(
      builtStopsNeedingHydration({
        venueDataReady: true,
        builtIds: ["v1", "v2"],
        venueById: onTheMap,
        askedIds: none,
      }),
    ).toEqual(["v2"]);
  });

  it("requests detail for a priced slim stop without its pint identity", () => {
    const pins = new Map([["v1", makeVenue({ cheapestPrice: 6.15, cheapestPint: "", prices: [] })]]);
    expect(builtStopsNeedingHydration({
      venueDataReady: true, builtIds: ["v1"], venueById: pins, askedIds: none,
    })).toEqual(["v1"]);
  });
});

describe("detailStatusFor", () => {
  const status = new Map<string, VenueDetailStatus>();

  it("is retired when the detail held is a pub that left the map, however it arrived", () => {
    const detail = new Map<string, Venue>([["v1", { ...makeVenue(), retired: true }]]);
    expect(detailStatusFor("v1", detail, status)).toBe("retired");
  });
});

describe("restoredSessionFrame", () => {
  const seed = {
    selectedVenueId: "",
    filters: { query: "seeded" },
    landmarkId: "",
    builtIds: ["a", "b"],
    mode: "build",
  } as never;
  const shouldOpenPlanningInitially = () => false;

  it("never puts a saved session's search back on a bare /map", () => {
    // A remembered query narrowed the priced pins to its matches, so a reload
    // of /map opened on a map with no £ labels and a stale word in the field.
    const saved = { ...initialFilters, query: "Hatton", maxPrice: 6 } as Filters;
    const frame = restoredSessionFrame({
      seed: { ...(seed as object), filters: { ...initialFilters } } as never,
      restoredSession: { filters: saved },
      resumeSeed: null,
      cityId: "london",
      search: "",
      shouldOpenPlanningInitially,
    });
    expect(frame.filters.query).toBe("");
    // Every other saved filter still comes back.
    expect(frame.filters.maxPrice).toBe(6);
  });
});

describe("mapSelectionFrame", () => {
  const crown = { id: "v1", name: "The Crown" } as never;
  const venueById = new Map([["v1", crown]]) as never;
  const isPubVenue = () => true;

  it("opens the detail sheet for a curated pin", () => {
    const answer = mapSelectionFrame({
      selectedVenueId: "v1",
      selectedVenue: crown,
      selectedBasePub: null,
      venueById,
      isPubVenue,
    });
    expect(answer.selectedId).toBe("v1");
    expect(answer.resolvable).toBe(true);
    expect(answer.isPub).toBe(true);
    expect(answer.basePubOpen).toBe(false);
    expect(answer.detailOpen).toBe(true);
  });
});

describe("routeDrinkLensCategory", () => {
  it.each(["wine", "soft-drink", "alcohol-free"])("prices a %s route from its own index", (drinkCategory) => {
    expect(routeDrinkLensCategory({ drinkCategory, drinkSubtype: "", drinkBrand: "" })).toBe(drinkCategory);
  });
});

describe("generated plan drink selection", () => {
  it.each(DRINK_CATEGORIES.filter((category) => category !== "soft-drink"))(
    "keeps a zero-proof %s context alcohol-free",
    (drinkCategory) => {
      expect(generatedMapDrinkLane({ drinkCategory, zeroProof: true })).toBe("alcohol-free");
    },
  );
});

describe("map pins during search", () => {
  it("keeps price and story filters while a reader edits a pub name", () => {
    const filters = { ...initialFilters, query: "Ice Wharf", maxPrice: 5, requireHeritage: true };
    expect(mapPinFilters(filters)).toEqual({ ...filters, query: "" });
  });
});
