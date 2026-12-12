import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listEnabledCities } from "@/lib/cities";
import { buildMapSearchIndex, mapSearchPostcode, mapSearchPintRank, prepareMapSearchIndex } from "@/lib/mapSearchIndex";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { normalizeRows } from "@/lib/normalizeSlimVenues";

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
  const prepared = prepareMapSearchIndex(buildMapSearchIndex(cities, packs));
  await writeFile(join(process.cwd(), "public/data/map-search-index.json"), JSON.stringify(prepared));
}

void main();
