import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Amenity } from "@/components/map/venueInspectorBits";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { filterMapVenues } from "@/lib/filterMapVenues";
import { groupVenuePrices, initialFilters, venueAmenityStatus, type Venue, type VenuePrice, type VenueFeatureObservation } from "@/lib/venues";
import { mergeLazyDetailPins } from "@/lib/lazyVenueDetail";
import { slimVenueToPin } from "@/lib/slimPins";
import type { SlimVenue } from "@/lib/venuesSlim";
import { buildVenueFeatureHints } from "@/scripts/lib/venueFeatureHints.mjs";
import { londonOsmCandidates } from "@/lib/outerLondonOwnership.mjs";

const pin = (id: string, extras: Partial<Venue> = {}) => ({ ...slimVenueToPin({
  id, name: id, lat: 51.5, lng: -0.1, cheapestPrice: null, borough: "London",
}), ...extras });

describe("sourced venue feature filters", () => {
  it("includes only stated beer gardens before details load", () => {
    const garden = pin("garden", { filterHints: { searchText: "", amenities: { food: false, cocktails: false, beerGarden: true, liveSports: false, nonAlcoholic: false }, curation: { nearWater: false, hasStory: false }, canonical: false } });
    expect(filterMapVenues([garden, pin("unknown")], { ...initialFilters, requireBeerGarden: true }, () => false)).toEqual([garden]);
  });
  it("keeps the Edinboro Castle garden after its real price rows hydrate", () => {
    const slimRows = JSON.parse(readFileSync("public/data/venues_slim.json", "utf8")).rows as SlimVenue[];
    const rows = JSON.parse(readFileSync("public/data/pint_prices_app_dataset.json", "utf8")) as VenuePrice[];
    const slim = slimRows.find((row) => row.id === "venue-1e1zj83");
    if (!slim) throw new Error("Edinboro Castle missing from committed slim pack");
    const detail = groupVenuePrices(rows.filter((row) => row.pub_name === "The Edinboro Castle"))[0];
    if (!detail) throw new Error("Edinboro Castle missing from committed price rows");
    expect(detail.amenityStatus?.beerGarden).toBe("unknown");
    expect(detail.amenities.beerGarden).toBe(false);
    expect(slim.filterHints?.beerGardenSource).toEqual([true, "OpenStreetMap", "2026-12-25"]);
    const filters = { ...initialFilters, requireBeerGarden: true };
    const slimPin = slimVenueToPin(slim);
    expect(filterMapVenues([slimPin], filters, () => false)).toHaveLength(1);
    const hydrated = mergeLazyDetailPins([slimPin], new Map([[detail.id, detail]]));
    expect(filterMapVenues(hydrated, filters, () => false)).toHaveLength(1);
    const status = venueAmenityStatus(hydrated[0] ?? detail).beerGarden;
    expect(status).toBe("unknown");
    expect(renderToStaticMarkup(createElement(Amenity, { status, label: "Beer garden" }))).toBe("");
  });
  it("rejects negative, undated, future, and unsupported garden source tuples", () => {
    const baseHints = { searchText: "", amenities: { food: false, cocktails: false, beerGarden: true, liveSports: false, nonAlcoholic: false }, curation: { nearWater: false, hasStory: false }, canonical: false };
    const rows = JSON.parse(readFileSync("public/data/pint_prices_app_dataset.json", "utf8")) as VenuePrice[];
    const detail = groupVenuePrices(rows.filter((row) => row.pub_name === "The Edinboro Castle"))[0];
    if (!detail) throw new Error("Edinboro Castle missing from committed price rows");
    const observations: Array<VenueFeatureObservation | undefined> = [
      undefined,
      [false, "OpenStreetMap", "2026-10-05"],
      [true, "OpenStreetMap", "not-a-date"],
      [true, "OpenStreetMap", "2999-01-01"],
      [true, "Google Places", "2026-10-05"],
    ];
    for (const beerGardenSource of observations) {
      const slim = pin(detail.id, { filterHints: { ...baseHints, beerGardenSource } });
      const hydrated = mergeLazyDetailPins([slim], new Map([[detail.id, detail]]));
      expect(filterMapVenues(hydrated, { ...initialFilters, requireBeerGarden: true }, () => false)).toEqual([]);
    }
  });
});

describe("feature hint source join", () => {
  const venues = [{ id: "venue-a", name: "The Anchor", lat: 51.5, lng: -0.1 }];
  const pubs = [{ osmId: "node/1", curatedRef: { source: "curated-london-slim", id: "venue-a" } }];
  it("uses the day the OSM snapshot was read when the pub check only gives a month", () => {
    const fact = {
      osmId: "node/1", checkDate: "2026-08", readOn: "2026-12-15", dog: "yes", outdoorSeating: "yes",
    };
    const hints = (dates: Partial<typeof fact>) =>
      buildVenueFeatureHints(venues, londonOsmCandidates(venues, pubs), [{ ...fact, ...dates }], []).get("venue-a");
    for (const checkDate of ["2026-08", "2026-02-30", "2999-12-01"]) {
      expect(hints({ checkDate })).toMatchObject({
        dogsWelcome: [true, "OpenStreetMap", fact.readOn],
        outdoorSeating: [true, "OpenStreetMap", fact.readOn],
      });
    }
    expect(hints({ checkDate: "2026-08-02" })?.dogsWelcome?.[2]).toBe("2026-08-02");
    expect(hints({ readOn: "2026-12" })).toBeUndefined();
  });
  it("keeps a stated no and rejects ambiguous OSM matches", () => {
    const single = buildVenueFeatureHints(venues, londonOsmCandidates(venues, pubs), [
      { osmId: "node/1", readOn: "2026-10-05", outdoorSeating: "no" },
    ], []);
    expect(single.get("venue-a")?.outdoorSeating?.[0]).toBe(false);
    const duplicate = [...pubs, { ...pubs[0], osmId: "node/2" }];
    const ambiguous = buildVenueFeatureHints(venues, londonOsmCandidates(venues, duplicate), [
      { osmId: "node/1", readOn: "2026-10-05", outdoorSeating: "yes" },
      { osmId: "node/2", readOn: "2026-10-05", beerGarden: "yes" },
    ], []);
    expect(ambiguous.size).toBe(0);
  });
});

describe("sport and dog map choices", () => {
  it("excludes unknown sport before details load", () => {
    const unknown = pin("unknown", { amenities: { ...pin("unknown").amenities, liveSports: true } });
    expect(filterMapVenues([unknown], { ...initialFilters, requireLiveSports: true }, () => false)).toEqual([]);
  });
});

it("keeps explicit sport and dog absences authoritative after hydration", () => {
  const base = pin("conflict");
  const filterHints = { searchText: "", amenities: { food: false, cocktails: false, beerGarden: false, liveSports: true, nonAlcoholic: false }, curation: { nearWater: false, hasStory: false }, canonical: false, liveSportsSource: [false, "OpenStreetMap", "2026-10-05"] as const, dogsWelcome: [false, "Pub website", "2026-10-09"] as const };
  const detail = { ...base, amenities: { ...base.amenities, liveSports: true }, osmFacts: { osmId: "node/1", readOn: "2026-10-05", dog: "yes" } };
  const hydrated = mergeLazyDetailPins([{ ...base, filterHints }], new Map([[base.id, detail]]));
  for (const filter of ["requireLiveSports", "requireDogFriendly"] as const) {
    expect(filterMapVenues(hydrated, { ...initialFilters, [filter]: true }, () => false)).toEqual([]);
  }
});

it("does not recommend a pub with a conflicting or restricted dog policy", () => {
  const siteFacts = { sourceUrl: "https://example.org", readOn: "2026-01-01", dogs: { policy: "welcome" as const, evidence: "Dogs welcome" } };
  const pubs = ["yes", "leashed", "outside", "no"].map((dog) =>
    pin(dog, { siteFacts, osmFacts: { osmId: "node/1", readOn: "2026-01-01", dog } }));
  expect(filterMapVenues([...pubs, pin("unknown")], { ...initialFilters, requireDogFriendly: true }, () => false)
    .map(({ id }) => id)).toEqual(["yes", "leashed"]);
});
