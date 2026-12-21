import { describe, expect, it } from "vitest";

import { GET } from "@/app/api/venue/[id]/route";
import { venuePriceLane, venuePriceLaneObservedGbp } from "@/lib/venuePriceLane";
import { filterMapVenues } from "@/lib/filterMapVenues";
import { slimVenueToPin } from "@/lib/slimPins";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { groupVenuePrices, initialFilters, type VenuePrice } from "@/lib/venues";
import type { SlimVenue } from "@/lib/venuesSlim";
import { PINT_DATASET as dataset, readBundledJson } from "./helpers/bundledData";

const slimDataset = readBundledJson<{ rows: unknown[] }>("public/data/venues_slim.json");

describe("published Moon on the Square identity", () => {
  const canonicalId = "venue-86sj0g";
  const retiredId = "venue-g9jxzs";
  const fullVenues = groupVenuePrices(dataset as VenuePrice[]);
  const slimVenues = (slimDataset.rows as SlimVenue[]).map(slimVenueToPin);

  it("uses the same pin for the updated menu and the original London archive", () => {
    for (const [venues, price] of [[slimVenues, 1.99], [fullVenues, 2.43]] as const) {
      const filtered = filterMapVenues(venues, { ...initialFilters, query: "Moon on the Square" }, () => false);
      expect(filtered.map((venue) => venue.id)).toEqual([canonicalId]);
      expect(filtered[0]?.cheapestPrice).toBe(price);
      expect(venues.some((venue) => venue.id === retiredId)).toBe(false);
    }
  });

  it("keeps the £1.99 slim pin price after reading the venue detail", async () => {
    const res = await GET(new Request(`http://localhost/api/venue/${canonicalId}`), {
      params: Promise.resolve({ id: canonicalId }),
    });
    expect(res.status).toBe(200);
    const { venue } = await res.json();
    expect(venue.id).toBe(canonicalId);
    const lane = venuePriceLane(venue, null, venue.sourcedPrice, venue.bundlePrices);
    if (!lane) throw new Error("The hydrated pin lost its listed pint");
    expect(lane).toMatchObject({ lane: "listed", listed: {
      priceGbp: 1.99, publisher: "Spooners", sourceUrl: "https://chneau.github.io/spooners/?venue=227",
    } });
    expect(venuePriceLaneObservedGbp(lane)).toBe(slimVenues.find((pin) => pin.id === canonicalId)?.cheapestPrice);
  });

  it("resolves the retired Wetherspoon id to the OSM pin", async () => {
    const aliases = await loadVenueAliasResolver();
    expect(aliases.canonical(retiredId)).toBe(canonicalId);
  });
});
