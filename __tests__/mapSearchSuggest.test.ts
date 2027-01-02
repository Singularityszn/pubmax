import { describe, expect, it } from "vitest";

import {
  buildMapPlaceSuggestions,
  buildMapSearchSuggestions,
  formatSuggestDistance,
  LOCALITY_FLY_ZOOM,
  mapSearchVenuesLeadAreas,
} from "@/lib/mapSearchSuggest";
import { UK_PLACE_MAP_ZOOM } from "@/lib/ukPlaceMapArrival";
import { type UkPlace } from "@/lib/ukPlaceSearch";
import { type Locality } from "@/lib/localities";
import { getNightArea } from "@/lib/nightAreas";
import type { Venue } from "@/lib/venues";
// The committed gazetteer — tests read it directly; the generation script
// (scripts/gen_london_localities.mjs) is never run here (hermetic).
import { defined } from "@/__tests__/helpers/defined";

// Minimal Venue factory — only the fields the suggest models read matter.
function venue(overrides: Partial<Venue> & { id: string }): Venue {
  return {
    name: `Pub ${overrides.id}`,
    latitude: 51.5,
    longitude: -0.12,
    primaryBorough: "Westminster",
    cheapestPrice: null,
    latestContributorPrice: null,
    ...overrides,
  } as Venue;
}

const UK_PLACES: UkPlace[] = [
  {
    name: "Sheffield",
    lat: 53.3800941,
    lng: -1.4789213,
    kind: "city",
    context: "S",
    search: "sheffield",
  },
  {
    name: "Didsbury",
    lat: 53.4181794,
    lng: -2.23144,
    kind: "suburb",
    context: "M",
    search: "didsbury",
  },
  {
    name: "Camden",
    lat: 51.5389171,
    lng: -0.1418712,
    kind: "suburb",
    context: "NW",
    search: "camden",
  },
  {
    name: "Bath",
    lat: 51.38,
    lng: -2.36,
    kind: "city",
    context: "BA",
    search: "bath",
  },
];

const soho = getNightArea("piccadilly-soho");

// A map centre far from Shoreditch so distance ordering is unambiguous.
const CENTRE: [number, number] = [soho.centre.lng, soho.centre.lat];

describe("drink-aware venue suggestions", () => {
  const venues = [
    venue({ id: "restaurant", name: "Soho Kitchen", kind: "restaurant", cheapestPrice: 12 }),
    venue({ id: "pub", name: "The Soho Arms", kind: "pub", latitude: 51.51, cheapestPrice: 5.2 }),
    venue({ id: "cocktails", name: "Soho Cocktails", kind: "bar", cheapestPrice: 10 }),
  ];

  it("puts a priced pub above nearer food and cocktail matches in Pints", () => {
    const result = buildMapSearchSuggestions({ cityId: "london", query: "Soho", venues,
      userLocation: null, mapCenter: [-0.12, 51.5], drinkCategory: "beer" });
    expect(result.pubs.map((item) => item.id)).toEqual(["pub", "cocktails", "restaurant"]);
    expect(result.pubs[0]?.priceLabel).toBe("£5.20");
    expect(result.pubs.find((item) => item.id === "restaurant")?.priceLabel).toBeNull();
  });

  it("keeps an exact venue name above an area-like pint match", () => {
    const result = buildMapSearchSuggestions({ cityId: "london", query: "Soho Kitchen",
      venues: [...venues, venue({ id: "other", name: "Soho Kitchen Arms", kind: "pub", cheapestPrice: 4 })],
      userLocation: null, mapCenter: [-0.12, 51.5], drinkCategory: "beer" });
    expect(result.pubs[0]?.id).toBe("restaurant");
  });
});

describe("formatSuggestDistance — honest, origin-aware register", () => {
  it("reads the viewer's own distance as 'away'", () => {
    expect(formatSuggestDistance(0, "user")).toBe("right here");
    expect(formatSuggestDistance(0.42, "user")).toBe("420 m away");
    expect(formatSuggestDistance(0.949, "user")).toBe("949 m away");
    expect(formatSuggestDistance(0.95, "user")).toBe("950 m away");
    expect(formatSuggestDistance(0.999, "user")).toBe("999 m away");
    expect(formatSuggestDistance(0.9996, "user")).toBe("1.0 km away");
    expect(formatSuggestDistance(1, "user")).toBe("1.0 km away");
    expect(formatSuggestDistance(1.25, "user")).toBe("1.3 km away");
  });
});

describe("buildMapSearchSuggestions — the as-you-type popup model", () => {
  it("matches a modelled area by name (the Hackney screenshot gap: areas surface)", () => {
    const result = buildMapSearchSuggestions({
      cityId: "london",
      query: "shored",
      venues: [],
      userLocation: null,
      mapCenter: CENTRE,
    });
    expect(result.areas.map((a) => a.slug)).toContain("shoreditch");
    expect(result.hasResults).toBe(true);
  });

  it("carries a verified pub price when one exists, null otherwise", () => {
    const venues = [
      venue({ id: "priced", name: "Priced Arms", cheapestPrice: 5.2 }),
      venue({ id: "unpriced", name: "Unpriced Arms", cheapestPrice: null }),
    ];
    const result = buildMapSearchSuggestions({
      cityId: "london",
      query: "arms",
      venues,
      userLocation: null,
      mapCenter: CENTRE,
    });
    const priced = result.pubs.find((p) => p.id === "priced");
    const unpriced = result.pubs.find((p) => p.id === "unpriced");
    expect(priced?.priceLabel).toBe("£5.20");
    expect(unpriced?.priceLabel).toBeNull();
  });

  it("omits a non-pub price when its compact provenance is incomplete", () => {
    const result = buildMapSearchSuggestions({
      cityId: "london",
      query: "anchor",
      venues: [
        venue({
          id: "bar",
          name: "Anchor Cocktail Bar",
          kind: "bar",
          cheapestPrice: 25,
        }),
      ],
      userLocation: null,
      mapCenter: CENTRE,
    });

    expect(result.pubs[0]).toMatchObject({
      priceLabel: null,
      anchor: null,
    });
  });
});

describe("buildMapPlaceSuggestions — in-map UK place search", () => {
  it("returns an uncovered place on the chooser arrival href at base zoom", () => {
    const results = buildMapPlaceSuggestions({
      query: "Sheffield",
      places: UK_PLACES,
      userLocation: null,
      mapCenter: CENTRE,
    });
    expect(results[0]).toMatchObject({
      name: "Sheffield",
      placeKind: "uncovered",
      href: "/map?place=Sheffield&lat=53.3800941&lng=-1.4789213",
      flyZoom: UK_PLACE_MAP_ZOOM,
      contextLabel: "S",
    });
    expect(defined(results[0]).center).toEqual([-1.4789213, 53.3800941]);
  });
});

// A tiny synthetic gazetteer — a locality, a modelled-area collision, and a
// same-named borough — so the ranking/dedup rules are exercised deterministically.
const LOCALITIES: Locality[] = [
  { name: "Willesden", lat: 51.549, lng: -0.229, borough: "Brent" },
  { name: "Cricklewood", lat: 51.556, lng: -0.213, borough: "Brent" },
  { name: "Shoreditch", lat: 51.524, lng: -0.079, borough: "Hackney" }, // modelled-area collision
];

describe("buildMapSearchSuggestions — localities (the basemap-label gap)", () => {
  it("gives a locality NO coverage chip and a deeper fly zoom (place, not a promise)", () => {
    const result = buildMapSearchSuggestions({
      cityId: "london",
      query: "cricklewood",
      venues: [],
      localities: LOCALITIES,
      userLocation: null,
      mapCenter: CENTRE,
    });
    const row = result.areas.find((a) => a.name === "Cricklewood");
    expect(row?.coverage).toBeNull();
    expect(row?.flyZoom).toBe(LOCALITY_FLY_ZOOM);
  });
});

describe("mapSearchVenuesLeadAreas — venue name matches lead areas", () => {
  it("puts an area named exactly what was typed above the pubs that only contain it", () => {
    const venues = [
      venue({ id: "clapham-north", name: "The Clapham North", latitude: 51.465, longitude: -0.13, primaryBorough: "Lambeth" }),
      venue({ id: "junction", name: "Junction (Clapham)", latitude: 51.464, longitude: -0.17, primaryBorough: "Wandsworth" }),
    ];
    const result = buildMapSearchSuggestions({
      cityId: "london", query: "clapham", venues, localities: [], userLocation: null, mapCenter: CENTRE,
    });
    expect(result.areas[0]?.name).toBe("Clapham");
    expect(result.exactArea).toBe(true);
    expect(mapSearchVenuesLeadAreas({
      query: "clapham", pubCount: result.pubs.length, exactArea: result.exactArea, topVenueName: result.pubs[0]?.name,
    })).toBe(false);
  });
});
