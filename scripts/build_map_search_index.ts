import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listEnabledCities } from "@/lib/cities";
import { buildMapSearchIndex, mapSearchPintRank } from "@/lib/mapSearchIndex";
import { normaliseMapSearchText, prepareMapSearchNames } from "@/lib/mapSearchNameMatch";
import { venueSearchNames } from "@/lib/venueSearchNames.mjs";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { normalizeRows } from "@/lib/venuesSlim";

async function main() {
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
        ...(mapSearchPintRank(venue.kind, venue.cheapestPrice) === 0 ? { pintPrice: venue.cheapestPrice! } : {}),
        ...(venue.priceObservedAt ? { priceObservedAt: venue.priceObservedAt } : {}),
      })),
    };
  }));
  const index = buildMapSearchIndex(cities, packs);
  const prepared = {
    ...index,
    venues: index.venues.map((venue) => ({
      ...venue,
      searchNames: prepareMapSearchNames(venueSearchNames(venue)),
      searchArea: normaliseMapSearchText(venue.area),
    })),
  };
  await writeFile(join(process.cwd(), "public/data/map-search-index.json"), JSON.stringify(prepared));
}

void main();
