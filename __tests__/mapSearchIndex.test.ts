import { describe, expect, it } from "vitest";

import {
  buildMapSearchIndex,
  mapSearchAmbiguousVenueIds,
  mapSearchStreet,
  prepareMapSearchIndex,
  searchMapSearchIndex,
  type MapSearchPack,
} from "@/lib/mapSearchIndex";
import { defined } from "@/__tests__/helpers/defined";
import { mapSearchDuplicateVenueLabelKeys, mapSearchDuplicateVenueQualifier } from "@/lib/mapSearchSuggest";

const cities = [
  { id: "bath" as const, displayName: "Bath" },
  { id: "london" as const, displayName: "London" },
];

const packs: MapSearchPack[] = [
  {
    cityId: "bath",
    venues: [
      { id: "venue-bath-crown", name: "Crown and Anchor", area: "Bath" },
      { id: "venue-bath-royal", name: "Royal Crescent Tavern", area: "Bath" },
      { id: "venue-bath-the-royal", name: "The Royal Crown", area: "Bath" },
    ],
  },
  { cityId: "london", venues: [] },
];

it.each([
  ["venue-25y8c7", "The Counting House, EC3", "The Counting House Cornhill"],
  ["venue-uor2nt", "The Ship EC3", "The Ship Hart Street"],
  ["venue-1mk5cdp", "The Beehive, Wandsworth", "The Beehive SW11"],
  ["venue-44kfjo", "The Spreadeagle", "The Spread Eagle, Croydon"],
])("finds the priced venue for %s by street or former label after the base pin is hidden", (id, name, query) => {
  const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
    { id, name, area: "London", hasPintPrice: true },
    { id: "another-pub", name, area: "London" },
  ] }]);
  for (const view of [index, prepareMapSearchIndex(index)]) {
    expect(searchMapSearchIndex(view, query).map((hit) => hit.id)).toEqual([id]);
  }
  const changed = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
    { id, name: "Another tenant", area: "London" },
  ] }]);
  expect(searchMapSearchIndex(changed, query)).toEqual([]);
});

describe("map search index", () => {
  it("shows each postcode when matching venue names differ only in case", () => {
    const cities = [{ id: "london" as const, name: "London" }, { id: "manchester" as const, name: "Manchester" }];
    const entries = [
      { type: "indexedVenue" as const, item: { kind: "venue" as const, id: "one", cityId: "manchester" as const, name: "Duke of York", area: "Manchester", postcode: "SK2 6LR" } },
      { type: "indexedVenue" as const, item: { kind: "venue" as const, id: "two", cityId: "manchester" as const, name: "Duke Of York", area: "Manchester", postcode: "M30 0EJ" } },
    ];
    const duplicates = mapSearchDuplicateVenueLabelKeys(entries, "london", cities);
    expect(entries.map((entry) => mapSearchDuplicateVenueQualifier(entry, duplicates, "london", cities, [])))
      .toEqual(["SK2 6LR", "M30 0EJ"]);
  });
  it("keeps postcodes for same-name venues with different capitalisation", () => {
    const index = buildMapSearchIndex(cities, [{ cityId: "bath", venues: [
      { id: "one", name: "Duke of York", area: "Bath", postcode: "BA1 1AA" },
      { id: "two", name: "Duke Of York", area: "Bath", postcode: "BA1 2BB" },
    ] }]);
    expect(prepareMapSearchIndex(index).venues.map((venue) => venue.postcode)).toEqual(["BA1 1AA", "BA1 2BB"]);
  });
  it("shows the detail street where same-name postcodes repeat or are missing", () => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "brixton", name: "The Windmill", area: "Lambeth", postcode: "SW4 9DE" },
      { id: "common", name: "The Windmill", area: "Lambeth", postcode: "SW4 9DE" },
      { id: "area-only", name: "The Windmill", area: "Lambeth" },
    ] }]);
    expect([...mapSearchAmbiguousVenueIds(index)]).toEqual(["brixton", "common", "area-only"]);
    const streets: Record<string, string | undefined> = {
      brixton: mapSearchStreet("22 Blenheim Gardens, Brixton Hill, London SW2 5BZ, UK", "Lambeth"),
      common: mapSearchStreet("Windmill Drive, London, SW4 9DE", "Lambeth"),
      "area-only": mapSearchStreet("Lambeth, Greater London", "Lambeth"),
    };
    const prepared = prepareMapSearchIndex({ ...index, venues: index.venues.map((venue) => ({ ...venue, street: streets[venue.id] })) });
    expect(prepared.venues.map(({ street, postcode }) => street ?? postcode ?? null))
      .toEqual(["22 Blenheim Gardens", "Windmill Drive", null]);
    expect(mapSearchStreet("143, south street, romford, rm1 1pl", "Havering")).toBe("143 South Street");
  });
  it.each([
    ["The Coach & Horses", "coach horses"],
    ["Lamb & Flag", "lamb flag"],
    ["The Dog & Duck", "dog duck"],
  ])("keeps the conjunction-free alias for %s", (name, query) => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "matched", name, area: "London" },
    ] }]);
    expect(searchMapSearchIndex(index, query).map((row) => row.id)).toEqual(["matched"]);
  });
  it.each(["lamb & flagg", "lamb and flagg", "lambandflag", "lamb & flag", "lamb and flga"])("recovers a bounded name alias or typo: %s", (query) => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "lamb", name: "Lamb and Flag", area: "Covent Garden" },
      { id: "lamp", name: "Lamp and Castle", area: "London" },
    ] }]);
    expect(searchMapSearchIndex(index, query).map((row) => row.id)).toEqual(["lamb"]);
    expect(searchMapSearchIndex(index, "lamb completely wrong")).toEqual([]);
  });
  it.each([
    { preferPints: true, expected: ["priced", "unpriced", "area-only"] },
    { preferPints: false, expected: ["unpriced", "priced", "area-only"] },
  ])("keeps name substrings ahead of area discovery before limiting: $preferPints", ({ preferPints, expected }) => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "unpriced", name: "East Riverside Inn", area: "Side", venueKind: "pub" },
      { id: "priced", name: "The Riverside Arms", area: "Westminster", venueKind: "pub", pintPrice: 5.2 },
      { id: "area-only", name: "A Tavern", area: "Side", venueKind: "pub", pintPrice: 4 },
    ] }]);
    for (const limit of [1, 2, 3]) {
      expect(searchMapSearchIndex(index, "side", limit, { preferPints }).map((row) => row.id))
        .toEqual(expected.slice(0, limit));
    }
  });

  it("uses all name aliases before area discovery and preserves every name tier", () => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "area-only", name: "A Tavern", area: "Side" },
      { id: "substring", name: "Riverside", area: "Side" },
      { id: "alias-substring", name: "Z Tavern", sourceName: "Riverside", area: "Side" },
      { id: "word-prefix", name: "The Side Arms", area: "Elsewhere" },
      { id: "label-prefix", name: "Side House", area: "Elsewhere" },
      { id: "exact", name: "Side", area: "Elsewhere" },
    ] }]);
    const expected = ["exact", "label-prefix", "word-prefix", "substring", "alias-substring", "area-only"];
    for (const limit of [1, 2, 3, 4, 5, 6]) {
      expect(searchMapSearchIndex(index, "side", limit).map((row) => row.id)).toEqual(expected.slice(0, limit));
    }
  });

  it.each([
    { preferPints: true, expected: ["george-iv", "george-dragon"] },
    { preferPints: false, expected: ["george-dragon", "george-iv"] },
  ])("ranks label and word prefixes in the same tier before limiting: $preferPints", ({ preferPints, expected }) => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "george-dragon", name: "George and Dragon, Fitzrovia", area: "Westminster", venueKind: "pub" },
      { id: "george-iv", name: "The George IV", area: "Westminster", venueKind: "pub", pintPrice: 6.5 },
    ] }]);
    expect(searchMapSearchIndex(index, "geor", 2, { preferPints }).map((row) => row.id)).toEqual(expected);
    expect(searchMapSearchIndex(index, "geor", 1, { preferPints }).map((row) => row.id)).toEqual(expected.slice(0, 1));

    index.venues = [...index.venues, { id: "exact", name: "Geor", area: "Westminster", cityId: "london", venueKind: "bar" }];
    expect(searchMapSearchIndex(index, "geor", 1, { preferPints }).map((row) => row.id)).toEqual(["exact"]);
  });

  it.each([true, false])("ranks a complete name word above a partial word before limiting: %s", (preferPints) => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "partial", name: "Churchills", area: "Wandsworth", venueKind: "pub", pintPrice: 4.2 },
      { id: "word", name: "The Churchill Arms", area: "Kensington", venueKind: "pub" },
      { id: "exact", name: "Churchill", area: "London", venueKind: "pub" },
    ] }]);
    expect(searchMapSearchIndex(index, "churchill", 3, { preferPints }).map((row) => row.id))
      .toEqual(["exact", "word", "partial"]);
  });

  it("ranks supported pint pubs before the result limit without changing other modes", () => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "restaurant", name: "Soho A Kitchen", area: "Soho", venueKind: "restaurant", pintPrice: 12 },
      { id: "unpriced", name: "Soho B Arms", area: "Soho", venueKind: "pub" },
      { id: "priced", name: "Soho C Arms", area: "Soho", venueKind: "pub", pintPrice: 4.7 },
    ] }]);
    expect(searchMapSearchIndex(index, "Soho", 1, { preferPints: true })[0]?.id).toBe("priced");
    expect(searchMapSearchIndex(index, "Soho", 1, { preferPints: false })[0]?.id).toBe("restaurant");
    expect(searchMapSearchIndex(index, "Soho A Kitchen", 1, { preferPints: true })[0]?.id).toBe("restaurant");
  });

  it("ranks an old prebuilt price as priced", () => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "unpriced", name: "The Crown", area: "Bow" },
      { id: "old", name: "The Crown", area: "Camden", hasPintPrice: true, priceObservedAt: "2000-01-01" },
    ] }]);
    expect(searchMapSearchIndex(index, "crown", 2, { preferPints: true }).map((row) => row.id))
      .toEqual(["old", "unpriced"]);
  });

  it("shows literal Hatton matches without unrelated fuzzy venue results", () => {
    const index = buildMapSearchIndex(cities, [{
      cityId: "london",
      venues: [
        { id: "hatton", name: "The Sir Christopher Hatton", area: "Hatton Garden" },
        { id: "chatterton", name: "Chatterton Arms", area: "Bromley" },
        { id: "palm", name: "Palm Riverside | Shisha & Hookah Lounge | Lebanese Restaurant | Cocktail Bar | Wandsworth London", area: "Wandsworth" },
      ],
    }]);

    expect(searchMapSearchIndex(index, "Hatton").map((result) => result.id))
      .toEqual(["hatton"]);
  });

  it("keeps only compact city and venue search fields", () => {
    const index = buildMapSearchIndex(cities, packs);

    expect(index.cities).toEqual([
      { id: "bath", name: "Bath" },
      { id: "london", name: "London" },
    ]);
    expect(index.venues[0]).toEqual({
      id: "venue-bath-crown",
      name: "Crown and Anchor",
      area: "Bath",
      cityId: "bath",
    });
    expect(Object.keys(defined(index.venues[0]))).toEqual(["id", "name", "area", "cityId"]);
  });

  it("ranks an exact name prefix ahead of a fuzzy venue match", () => {
    const index = buildMapSearchIndex(cities, packs);

    expect(searchMapSearchIndex(index, "royal")[0]).toMatchObject({
      id: "venue-bath-royal",
      kind: "venue",
    });
    expect(searchMapSearchIndex(index, "royal")[1]).toMatchObject({
      id: "venue-bath-the-royal",
      kind: "venue",
    });
    expect(defined(searchMapSearchIndex(index, "crwn")[0]).id).toBe("venue-bath-crown");
  });

  it("does not turn Hatton into unrelated venues across city maps", () => {
    const index = buildMapSearchIndex(
      [
        { id: "london", displayName: "London" },
        { id: "manchester", displayName: "Manchester" },
      ],
      [
        {
          cityId: "london",
          venues: [
            { id: "hatton", name: "The Sir Christopher Hatton", area: "Camden" },
            { id: "chatterton", name: "Chatterton Arms", area: "Bromley" },
            { id: "club", name: "Feltham Constitutional Club", area: "Hounslow" },
            { id: "fire-station", name: "Hammersmith Fire Station", area: "Hammersmith and Fulham" },
            { id: "moon", name: "Howl at The Moon", area: "Hackney" },
            {
              id: "lounge",
              name: "Palm Riverside | Shisha & Hookah Lounge | Lebanese Restaurant | Cocktail Bar | Wandsworth London",
              area: "Wandsworth",
            },
          ],
        },
        {
          cityId: "manchester",
          venues: [{ id: "hatters", name: "Hatters Food & Drinks Hall", area: "Manchester" }],
        },
      ],
    );

    expect(searchMapSearchIndex(index, "Hatton").map((result) => result.id)).toEqual(["hatton"]);
  });

  it("keeps spacing aliases and one missing letter without matching distant subsequences", () => {
    const index = buildMapSearchIndex(cities, [{
      cityId: "london",
      venues: [
        { id: "black-friar", name: "The Black Friar", area: "City of London" },
        { id: "crown", name: "The Crown", area: "Camden" },
      ],
    }]);

    expect(searchMapSearchIndex(index, "The Blackfriar").map((result) => result.id)).toEqual(["black-friar"]);
    expect(searchMapSearchIndex(index, "crwn").map((result) => result.id)).toEqual(["crown"]);
  });

  it("ranks an area or city match above venues named for that area", () => {
    const index = buildMapSearchIndex(cities, packs);

    expect(searchMapSearchIndex(index, "bath").slice(0, 2)).toEqual([
      { kind: "city", id: "bath", name: "Bath" },
      {
        kind: "venue",
        id: "venue-bath-crown",
        name: "Crown and Anchor",
        area: "Bath",
        cityId: "bath",
      },
    ]);
  });
});
