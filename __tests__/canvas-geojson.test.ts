import { describe, expect, it } from "vitest";
import thresholdsTable from "@/public/data/price_bands/thresholds.json";

import {
  createPubPinBuilder,
  priceBucket,
  pubsToGeoJSON,
  routeLegTimes,
  routeToLine,
} from "@/lib/mapGeoJson";
import type { VenueSignal } from "@/lib/venueSignal";
import {
  corroboratedPriceDrop,
  mergeVenueDrops,
  provisionalPintDropVenueIds,
  type SummaryDrop,
  type Venue,
} from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "venue-1",
    name: "The Test Arms",
    address: "Somewhere",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "Southwark",
    visibleBoroughs: [],
    prices: [],
    cheapestPrice: null,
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

describe("priceBucket", () => {
  it.each([
    { label: "default", area: undefined, thresholds: thresholdsTable.all },
    { label: "London", area: { city: "london" }, thresholds: thresholdsTable.cities.london },
    { label: "thin city", area: { city: "bath" }, thresholds: thresholdsTable.all },
    { label: "unknown city", area: { city: "atlantis" }, thresholds: thresholdsTable.all },
    { label: "missing city", area: { city: null }, thresholds: thresholdsTable.all },
    { label: "missing area", area: null, thresholds: thresholdsTable.all },
  ])("maps the published $label boundaries to 0/1/2 and no price to 3", ({ area, thresholds }) => {
    const { cheapMaxGbp, averageMaxGbp } = thresholds;
    expect(priceBucket(null, area)).toBe(3);
    expect(priceBucket(cheapMaxGbp, area)).toBe(0);
    expect(priceBucket(cheapMaxGbp + 0.01, area)).toBe(1);
    expect(priceBucket(averageMaxGbp, area)).toBe(1);
    expect(priceBucket(averageMaxGbp + 0.01, area)).toBe(2);
    expect(priceBucket(6.5, area)).toBe(6.5 <= cheapMaxGbp ? 0 : 6.5 <= averageMaxGbp ? 1 : 2);
  });
});

describe("route time bubbles", () => {

  it("reads a routed leg as walked minutes, and skips a leg with no middle or no length", () => {
    const fc = routeLegTimes([
      { distanceKm: 0.5, source: "ors", midpoint: [-0.13, 51.51] },
      { distanceKm: 0.5, source: "straight", midpoint: [-0.12, 51.51] },
      { distanceKm: 0.5, source: "ors" },
      { distanceKm: 0, source: "ors", midpoint: [-0.11, 51.51] },
    ]);
    expect(fc.features.map((feature) => feature.properties?.label)).toEqual(["7 min", "~7 min"]);
  });
});

describe("routeToLine", () => {

  it("returns a single LineString with coords in order for >=2", () => {
    const a = makeVenue({ id: "a", longitude: -0.1, latitude: 51.5 });
    const b = makeVenue({ id: "b", longitude: -0.2, latitude: 51.6 });
    const fc = routeToLine([a, b]);
    expect(fc.features).toHaveLength(1);
    const geom = fc.features[0]?.geometry;
    expect(geom?.type).toBe("LineString");
    expect((geom as GeoJSON.LineString).coordinates).toEqual([
      [-0.1, 51.5],
      [-0.2, 51.6],
    ]);
    // Marks the instant paint as the approximate (dashed) route until the
    // /api/walk-route road geometry upgrades it.
    expect(fc.features[0]?.properties).toEqual({ source: "straight" });
  });
});

describe("pubsToGeoJSON", () => {
  const signals = new Map<string, VenueSignal>();

  it("keeps the right pub's price through search, a new Pint Drop and clearing the search", () => {
    const build = createPubPinBuilder();
    const pubs = [makeVenue({ id: "a", cheapestPrice: 5 }), makeVenue({ id: "b", cheapestPrice: 6 })];
    const matches = new Set(["b"]);
    const updated = new Map([["a", { hasPintDrops: true, latestContributorPrice: 4.5 }]]);
    const first = build(pubs, signals, null);
    const search = build(pubs, signals, null, null, null, null, null, null, null, 0, matches);
    const drop = build(pubs, updated, null, null, null, null, null, null, null, 0, matches);
    const cleared = build(pubs, updated, null);
    const reordered = build([...pubs].reverse(), updated, null);

    const pin = (data: GeoJSON.FeatureCollection) => data.features[0]?.properties;
    expect(pin(first)).toMatchObject({ id: "a", priceLabel: "£5.00", serves: true });
    expect(pin(search)).toMatchObject({ id: "a", priceLabel: "£5.00", serves: false });
    expect(pin(drop)).toMatchObject({ id: "a", priceLabel: "£4.50", serves: false });
    expect(pin(cleared)).toMatchObject({ id: "a", priceLabel: "£4.50", serves: true });
    expect(pin(reordered)).toMatchObject({ id: "b", priceLabel: "£6.00", serves: true });
  });

  it("marks serves=false when a favoritePint returns no beer price, or a search does not answer the pub", () => {
    const venue = makeVenue({ id: "no-beer" });
    const props = pubsToGeoJSON([venue], signals, "some-unserved-beer").features[0]?.properties;
    expect(props?.serves).toBe(false);
    expect(props?.bucket).toBe(priceBucket(null)); // no lens, no beer price
    const searched = (ids: string[]) => pubsToGeoJSON([venue], signals, null, null, null, null, null, null, null, 0, new Set(ids)).features[0]?.properties?.serves;
    expect([searched([]), searched(["no-beer"])]).toEqual([false, true]);
  });

  it("defaults a hintless pub to the pint glyph, never a synthetic accent (The Black Friar)", () => {
    // venue-1sw9ofl's id hashes to the "cocktail" accent, which previously
    // painted this ale-led heritage pub with a martini pin. With no recorded
    // drinkCategories the resting pin must fall back to the honest pint glyph.
    const venue = makeVenue({ id: "venue-1sw9ofl", cheapestPrice: 6 });
    const props = pubsToGeoJSON([venue], signals, null).features[0]?.properties;
    expect(props?.drinkKind).toBe("pint");
  });

  it("uses venue-type glyphs and type-relative bands for curated non-pubs", () => {
    const bar = makeVenue({
      id: "bar",
      kind: "bar",
      priceBand: 1,
      cheapestPrice: 18,
    });
    const food = makeVenue({
      id: "food",
      kind: "food",
      priceBand: 0,
      cheapestPrice: 12,
    });
    const restaurant = makeVenue({
      id: "restaurant",
      kind: "restaurant",
      priceBand: 2,
      cheapestPrice: 35,
    });
    const club = makeVenue({ id: "club", kind: "club" });
    const [barFeature, foodFeature, restaurantFeature, clubFeature] = pubsToGeoJSON(
      [bar, food, restaurant, club],
      signals,
      null,
    ).features;
    expect(barFeature?.properties).toMatchObject({
      kind: "bar",
      drinkKind: "coupe",
      bucket: 1,
    });
    expect(foodFeature?.properties).toMatchObject({
      kind: "food",
      drinkKind: "skewer",
      bucket: 0,
    });
    expect(String(barFeature?.properties?.icon)).toContain("coupe-1");
    expect(String(foodFeature?.properties?.icon)).toContain("skewer-0");
    expect(restaurantFeature?.properties).toMatchObject({
      kind: "restaurant",
      drinkKind: "fork",
      bucket: 2,
    });
    expect(String(restaurantFeature?.properties?.icon)).toContain("fork-2");
    expect("priceLabel" in (restaurantFeature?.properties ?? {})).toBe(false);
    expect(clubFeature?.properties).toMatchObject({
      kind: "club",
      drinkKind: "coupe",
    });
  });
});

describe("pubsToGeoJSON experience-lens price isolation", () => {
  it("prints only the selected drink price and never borrows pint state", () => {
    const venue = makeVenue({ id: "soft", cheapestPrice: 6 });
    const signals = new Map<string, VenueSignal>([
      [
        "soft",
        {
          hasPintDrops: true,
          latestContributorPrice: 5,
        },
      ],
    ]);
    const lensPrices = new Map([
      ["soft", {
        venueId: "soft",
        category: "soft-drink" as const,
        categoryLabel: "Soft drinks",
        priceGbp: 3.2,
        submittedAt: 2_000,
        source: "community" as const,
      }],
    ]);
    const props = pubsToGeoJSON(
      [venue],
      signals,
      null,
      null,
      null,
      new Set(["soft"]),
      lensPrices,
    ).features[0]?.properties ?? {};

    expect(props.priceLabel).toBe("£3.20");
    expect(props.bucket).toBe(priceBucket(3.2));
    expect(props.drops).toBe(false);
    expect(props.provisional).toBe(false);
    expect(venue.cheapestPrice).toBe(6);
  });
});

// The pin's figure is a CLAIM about a pub, so its input stack is narrower than
// the colour band's: colour may be a hint, a number may not. These pin the
// three exclusions that keeps true.
describe("pubsToGeoJSON price label (only a sourced price gets a figure)", () => {
  const noSignals = new Map<string, VenueSignal>();
  const propsOf = (
    venue: Venue,
    signals = noSignals,
    favoritePint: string | null = null,
    provisional: ReadonlySet<string> | null = null,
  ) =>
    pubsToGeoJSON([venue], signals, favoritePint, null, null, provisional)
      .features[0]?.properties ?? {};

  it("labels a curated sourced price", () => {
    expect(
      propsOf(makeVenue({ id: "curated", cheapestPrice: 5.4 })).priceLabel,
    ).toBe("£5.40");
  });

  it("omits the property entirely on an unpriced pub - never a placeholder", () => {
    const props = propsOf(makeVenue({ id: "unpriced" }));
    expect("priceLabel" in props).toBe(false);
    expect(props.bucket).toBe(priceBucket(null));
  });

  it("never prints a demo seed, even though the seed still tints the pin", () => {
    // The seed exists so a city pack with null cheapestPrice still reads as a
    // map. A band is a hint; "£5.20" over a pub is a claim we cannot back.
    const signals = new Map<string, VenueSignal>([
      [
        "seeded",
        {
          hasPintDrops: true,
          latestContributorPrice: null,
          latestDemoPrice: 5.2,
        },
      ],
    ]);
    const props = propsOf(makeVenue({ id: "seeded" }), signals);
    expect("priceLabel" in props).toBe(false);
    expect(props.bucket).toBe(priceBucket(5.2));
  });

  it("never prints a non-pub anchor price - the figure idiom is the pint", () => {
    // Famous bar/food rows carry their anchor price (a house cocktail, a dish)
    // as cheapestPrice in the slim index; printed bare it would read as a pint
    // price. The band still paints; the sheet still shows the labelled anchor.
    const bar = propsOf(
      makeVenue({
        id: "anchored-bar",
        kind: "bar",
        priceBand: 2,
        cheapestPrice: 25,
      }),
    );
    expect(bar.bucket).toBe(2);
    expect("priceLabel" in bar).toBe(false);
    const food = propsOf(
      makeVenue({
        id: "anchored-food",
        kind: "food",
        priceBand: 0,
        cheapestPrice: 15,
      }),
    );
    expect(food.bucket).toBe(0);
    expect("priceLabel" in food).toBe(false);
    const restaurant = propsOf(
      makeVenue({
        id: "anchored-restaurant",
        kind: "restaurant",
        priceBand: 1,
        cheapestPrice: 32,
      }),
    );
    expect(restaurant.bucket).toBe(1);
    expect("priceLabel" in restaurant).toBe(false);
  });
});

describe("pubsToGeoJSON Pint Drop trust gate (AGENTS.md pin law: an uncorroborated report cannot reach either lane)", () => {
  // The composed drop-lane pipeline, exactly as PubMap wires it: drops fold
  // into the venue through mergeVenueDrops, into signals through
  // corroboratedPriceDrop (usePintDrops.venueSignals), and into the mark set
  // through provisionalPintDropVenueIds. The pin then reads all three.
  const NOW = Date.parse("2026-06-02T10:00:00.000Z");

  function makeDrop(overrides: Partial<SummaryDrop> = {}): SummaryDrop {
    return {
      drink: "Lager",
      priceGbp: 4.5,
      passedDownNote: "",
      provenance: "contributor",
      createdAt: "2026-06-01T10:00:00.000Z",
      handle: "first_drinker",
      ...overrides,
    };
  }

  function pinPropsFor(venue: Venue, drops: SummaryDrop[]) {
    const dropsByVenueId = new Map([[venue.id, drops]]);
    const [merged] = mergeVenueDrops([venue], dropsByVenueId, NOW);
    const candidate = corroboratedPriceDrop(drops);
    const signals = new Map<string, VenueSignal>([
      [
        venue.id,
        {
          hasPintDrops: drops.length > 0,
          latestContributorPrice: candidate?.priceGbp ?? null,
          latestContributorAt: candidate ? Date.parse(candidate.createdAt) : null,
          latestDemoPrice: null,
        },
      ],
    ]);
    const provisional = provisionalPintDropVenueIds(dropsByVenueId, NOW);
    return (
      pubsToGeoJSON([defined(merged)], signals, null, null, null, provisional)
        .features[0]?.properties ?? {}
    );
  }

  it("a single uncorroborated drop changes no band, prints no figure, and wears the mark", () => {
    const venue = makeVenue({ id: "lone-report", cheapestPrice: 6 });
    const props = pinPropsFor(venue, [makeDrop({ priceGbp: 4.5 })]);
    // Band and figure stay on the curated price - the drop moved neither lane.
    expect(props.bucket).toBe(priceBucket(6));
    expect(props.priceLabel).toBe("£6.00");
    // Visibility without authority: the pin says someone reported here.
    expect(props.provisional).toBe(true);
  });

  it("a single drop on an unpriced pub leaves it unpriced - no band, no label, just the mark", () => {
    const venue = makeVenue({ id: "lone-unpriced", cheapestPrice: null });
    const props = pinPropsFor(venue, [makeDrop({ priceGbp: 4.5 })]);
    expect(props.bucket).toBe(priceBucket(null));
    expect("priceLabel" in props).toBe(false);
    expect(props.provisional).toBe(true);
  });
});

// A cluster disc prints the CHEAPEST price its pubs say, which is a claim about
// those pubs exactly as a pin's tag is. So `clusterPrice` is stamped from the
// same sayable figure the tag prints and from nothing wider.
describe("pubsToGeoJSON clusterPrice (a cluster may only say what a pin would)", () => {
  const noSignals = new Map<string, VenueSignal>();
  const propsOf = (
    venue: Venue,
    signals = noSignals,
    lensPrices: Parameters<typeof pubsToGeoJSON>[6] = null,
  ) =>
    pubsToGeoJSON([venue], signals, null, null, null, null, lensPrices)
      .features[0]?.properties ?? {};

  it("never lets a demo seed claim a cheapest price", () => {
    const signals = new Map<string, VenueSignal>([
      ["seeded", { hasPintDrops: true, latestContributorPrice: null, latestDemoPrice: 5.2 }],
    ]);
    const props = propsOf(makeVenue({ id: "seeded", cheapestPrice: null }), signals);
    // The seed may tint the pin; it may not name a price on a disc.
    expect(props.bucket).toBe(priceBucket(5.2));
    expect("clusterPrice" in props).toBe(false);
  });

  it("never lets an anchor price pass as a pint", () => {
    // A famous bar's cheapestPrice is a £25 house cocktail, which a disc
    // printing "cheapest £25" would call the cheap pint.
    const props = propsOf(makeVenue({ id: "bar", kind: "bar", cheapestPrice: 25 }));
    expect("priceLabel" in props).toBe(false);
    expect("clusterPrice" in props).toBe(false);
  });

  it("stays silent while a drink lens owns the map, because a category price is not a pint", () => {
    const venue = makeVenue({ id: "lensed", cheapestPrice: 5.4 });
    const lensPrices = new Map([
      ["lensed", {
        venueId: "lensed",
        category: "wine" as const,
        categoryLabel: "Wine",
        priceGbp: 7,
        submittedAt: 2_000,
        source: "community" as const,
      }],
    ]);
    expect("clusterPrice" in propsOf(venue, noSignals, lensPrices)).toBe(false);
    // An empty lens still means a view owns the map.
    expect("clusterPrice" in propsOf(venue, noSignals, new Map())).toBe(false);
  });
});
