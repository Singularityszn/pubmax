import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listEnabledCities } from "@/lib/cities";
import {
  buildMapSearchIndex,
  mapSearchAmbiguousVenueIds,
  mapSearchPostcode,
  mapSearchPintRank,
  mapSearchStreet,
  prepareMapSearchIndex,
} from "@/lib/mapSearchIndex";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { normalizeRows } from "@/lib/normalizeSlimVenues";
import { venueDetailAddress } from "@/lib/venueDetailIndex";

async function main() {
  const cities = listEnabledCities();
  const packs = await Promise.all(cities.map(async (city) => {
    const payload = JSON.parse(await readFile(join(process.cwd(), "public", city.slimVenuesPath), "utf8"));
    const rawRows = rowsFromSlimPayload(payload);
    if (!rawRows?.length) throw new Error(`No search venues for ${city.id}`);
    const rows = normalizeRows(rawRows);
    if (rows.length !== rawRows.length) throw new Error(`Invalid search venues for ${city.id}`);
    return {
      cityId: city.id,
      venues: rows.map((venue) => ({
        id: venue.id,
        name: venue.name,
        ...(venue.sourceName ? { sourceName: venue.sourceName } : {}),
        area: venueAreaLabel({ locality: venue.locality, primaryBorough: venue.borough }),
        ...(mapSearchPostcode(venue.filterHints?.searchText) ? { postcode: mapSearchPostcode(venue.filterHints?.searchText) } : {}),
        ...(venue.kind !== undefined ? { venueKind: venue.kind } : {}),
        ...(mapSearchPintRank(venue.kind, venue.cheapestPrice) === 0 ? { hasPintPrice: true } : {}),
        ...(venue.priceObservedAt ? { priceObservedAt: venue.priceObservedAt } : {}),
      })),
    };
  }));
  const index = buildMapSearchIndex(cities, packs);
  const ambiguous = mapSearchAmbiguousVenueIds(index);
  const venues = await Promise.all(index.venues.map(async (venue) => {
    const street = ambiguous.has(venue.id) ? mapSearchStreet(await venueDetailAddress(venue.id), venue.area) : undefined;
    return street ? { ...venue, street } : venue;
  }));
  const prepared = prepareMapSearchIndex({ ...index, venues });
  await writeFile(join(process.cwd(), "public/data/map-search-index.json"), JSON.stringify(prepared));
}

void main();
