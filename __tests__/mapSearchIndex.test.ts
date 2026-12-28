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
  it.each(["lamb & flagg", "lamb and flagg", "lambandflag", "lamb & flag", "lamb and flga"])("recovers a bounded name alias or typo: %s", (query) => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "lamb", name: "Lamb and Flag", area: "Covent Garden" },
      { id: "lamp", name: "Lamp and Castle", area: "London" },
    ] }]);
    expect(searchMapSearchIndex(index, query).map((row) => row.id)).toEqual(["lamb"]);
    expect(searchMapSearchIndex(index, "lamb completely wrong")).toEqual([]);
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

  it("finds one of several same-name pubs by its name and the start of its area", () => {
    const index = buildMapSearchIndex(cities, [{ cityId: "london", venues: [
      { id: "crown-hillingdon", name: "The Crown", area: "Hillingdon" },
      { id: "crown-soho", name: "The Crown", area: "Soho" },
      { id: "crown-kensington", name: "The Crown", area: "Kensington and Chelsea" },
      { id: "crown-court", name: "Crown Court Tavern", area: "Camden" },
      { id: "crown-kettle", name: "The Crown & Kettle", area: "Camden" },
      { id: "moons-brent", name: "J.J. Moon's", area: "Brent" },
    ] }]);
    for (const view of [index, prepareMapSearchIndex(index)]) {
      const ids = (query: string) => searchMapSearchIndex(view, query).map((hit) => hit.id);
      expect(ids("The Crown Hillingdon")).toEqual(["crown-hillingdon"]);
      expect(ids("crown hill")).toEqual(["crown-hillingdon"]);
      expect(ids("jj moons brent")).toEqual(["moons-brent"]);
      expect(ids("crown court")).toEqual(["crown-court"]);
      // A match on the name itself stays first. A near miss on the name comes after the pub in the named area.
      expect(ids("crown ke")).toEqual(["crown-kettle", "crown-kensington"]);
      expect(ids("the crown s")[0]).toBe("crown-soho");
      expect(ids("the crown s")).toContain("crown-hillingdon");
    }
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
});
