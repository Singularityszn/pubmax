import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listEnabledCities } from "@/lib/cities";
import { buildMapSearchIndex, mapSearchPintRank, type MapSearchIndex } from "@/lib/mapSearchIndex";
import { normaliseMapSearchText, prepareMapSearchNames } from "@/lib/mapSearchNameMatch";
import { venueSearchNames } from "@/lib/venueSearchNames.mjs";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { normalizeRows } from "@/lib/normalizeSlimVenues";

async function writeCompact(index: MapSearchIndex) {
  const compact = {
    version: 1,
    cities: index.cities,
    venues: index.venues.map((venue) => {
      if ((venue.searchNames && JSON.stringify(venue.searchNames) !== JSON.stringify(prepareMapSearchNames(venueSearchNames(venue)))) ||
        (venue.searchArea !== undefined && venue.searchArea !== normaliseMapSearchText(venue.area)) || venue.pintPrice !== undefined) {
        throw new Error(`Cannot compact search fields for ${venue.id}`);
      }
      const row: (string | boolean | null)[] = [
        venue.id, venue.name, venue.area, venue.cityId,
        venue.sourceName ?? null, venue.venueKind ?? null,
        venue.hasPintPrice ?? null, venue.priceObservedAt ?? null,
      ];
      while (row.length > 4 && row.at(-1) === null) row.pop();
      return row;
    }),
  };
  await writeFile(join(process.cwd(), "public/data/map-search-index.json"), JSON.stringify(compact));
}

async function main() {
  if (process.argv[2] === "--compact-from" && process.argv[3]) {
    const index = JSON.parse(await readFile(process.argv[3], "utf8")) as MapSearchIndex;
    await writeCompact(index);
    return;
  }
  const cities = listEnabledCities();
  const packs = await Promise.all(cities.map(async (city) => {
    const payload = JSON.parse(await readFile(join(process.cwd(), "public", city.slimVenuesPath), "utf8"));
    const rawRows = rowsFromSlimPayload(payload, null);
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
        ...(venue.kind !== undefined ? { venueKind: venue.kind } : {}),
        ...(mapSearchPintRank(venue.kind, venue.cheapestPrice) === 0 ? { hasPintPrice: true } : {}),
        ...(venue.priceObservedAt ? { priceObservedAt: venue.priceObservedAt } : {}),
      })),
    };
  }));
  const index = buildMapSearchIndex(cities, packs);
  await writeCompact(index);
}

void main();
