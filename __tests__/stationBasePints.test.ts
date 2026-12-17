import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/venueIndex", () => ({ readCityVenueIndex: vi.fn() }));
vi.mock("@/lib/ukBaseIndex", () => ({ lookupUkBasePubs: vi.fn() }));
vi.mock("@/lib/ukPriceBundle.server", () => ({ ukPriceBundleReader: vi.fn() }));

import { fiverLine } from "@/lib/stationFiverLine.server";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { stationBasePints } from "@/lib/stationBasePints.server";
import { stationFromSlug } from "@/lib/stationPages";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { ukPriceBundleReader } from "@/lib/ukPriceBundle.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const station = stationFromSlug("acton-main-line")!;
const pub: UkBasePub = {
  id: "venue-uk-n288353870", name: "The Rocket", address: "Acton", kind: "pub",
  lat: station.lat, lng: station.lng, curatedVenueId: "", listedPint: [660, "2026-01-02"],
};
const pint: UkPriceBundleRow = {
  venueId: pub.id, name: pub.name, category: "beer", standing: "listed", lane: "listing-site",
  sourceUrl: "https://example.org/pub", publisher: "Example", observedAt: "2026-01-02",
  priceGbp: 6.6, drinkLabel: "Guinness", servingSize: "Pint", basis: null, sampleSize: null,
};

async function guide(record: UkBasePub, row: UkPriceBundleRow) {
  vi.mocked(lookupUkBasePubs).mockResolvedValue(new Map([[pub.id, { status: "ready", pub: record }]]));
  vi.mocked(ukPriceBundleReader).mockResolvedValue({ status: "ready", rowsFor: () => [row] });
  return stationBasePints(station);
}

describe("national map pints in a station guide", () => {
  it("finds Venue 5 from Eastcote only when the menu agrees with its map price", async () => {
    const eastcote = stationFromSlug("eastcote")!;
    const venue = {
      ...pub, id: "venue-uk-w586117496", name: "Venue 5", address: "Ruislip, HA4 9PB",
      lat: 51.56893, lng: -0.38986, listedPint: [575, "2026-12-15"],
    } satisfies UkBasePub;
    const quote = { ...pint, venueId: venue.id, priceGbp: 5.75, observedAt: "2026-12-15" };
    vi.mocked(lookupUkBasePubs).mockResolvedValue(new Map([[venue.id, { status: "ready", pub: venue }]]));
    vi.mocked(ukPriceBundleReader).mockResolvedValue({ status: "ready", rowsFor: () => [quote] });
    const results = await stationBasePints(eastcote);
    expect(results).toMatchObject([{ venue: { id: venue.id }, price: 5.75, evidence: { drinkLabel: "Guinness" } }]);
    expect(Math.round(results[0]!.distanceMetres)).toBe(975);
    vi.mocked(ukPriceBundleReader).mockResolvedValue({
      status: "ready", rowsFor: () => [{ ...quote, servingSize: "Bottle" }],
    });
    expect(await stationBasePints(eastcote)).toEqual([]);
  });

  it("only shares a pair when both station pins have matching named pints at £5 or less", async () => {
    const ids = ["venue-mcr-x1ehav", "venue-mcr-1cs05bu"];
    const venues = ids.map((id) => ({ id, name: "Example", borough: "Manchester", lat: 53.477, lng: -2.23 }));
    const price = { cheapestPrice: 5, cheapestPint: "Guinness", priceSource: "Example", priceObservedAt: "2026-01-02", measure: "pint" };
    const read = async (change: Partial<UkPriceBundleRow>, distance = 0) => {
      vi.mocked(readCityVenueIndex).mockResolvedValue(new Map(venues.map((venue) => [venue.id, {
        venue, slimVenue: { ...venue, ...price, lat: venue.lat + distance },
      }])));
      vi.mocked(ukPriceBundleReader).mockResolvedValue({ status: "ready", rowsFor: (id) => [
        { ...pint, venueId: id, priceGbp: 5, ...(id === ids[0] ? change : {}) },
      ] });
      return fiverLine();
    };
    expect(await read({})).toHaveLength(1);
    for (const change of [{ servingSize: "half" }, { servingSize: undefined }, { priceGbp: 5.01 },
      { drinkLabel: "Carling" }, { observedAt: "2025-12-01" }, { venueId: "wrong" }]) {
      expect(await read(change)).toEqual([]);
    }
    expect(await read({}, 1)).toEqual([]);
  });

  it("requires one published pint with the same venue, day and price as the pin", async () => {
    expect(await guide(pub, pint)).toMatchObject([{ price: 6.6, evidence: { drinkLabel: "Guinness" } }]);
    for (const change of [
      { venueId: "another" }, { priceGbp: 4 }, { servingSize: "half" }, { sourceUrl: null },
      { publisher: "" }, { observedAt: "2025-12-01" }, { standing: "estimate" as const },
    ]) expect(await guide(pub, { ...pint, ...change })).toEqual([]);
  });

  it("rejects aliases, promoted pubs, restricted venues and distant pins", async () => {
    for (const change of [
      { id: "another" }, { curatedVenueId: "venue-123" }, { name: "Members Only Bar" }, { lat: 52 },
    ]) expect(await guide({ ...pub, ...change }, pint)).toEqual([]);
  });
});
