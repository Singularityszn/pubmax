import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { listEnabledCities } from "@/lib/cities";
import { buildMapSearchIndex, mapSearchPostcode, mapSearchPintRank } from "@/lib/mapSearchIndex";
import { normaliseMapSearchText, prepareMapSearchNames } from "@/lib/mapSearchNameMatch";
import { venueSearchNames } from "@/lib/venueSearchNames.mjs";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { venueKindLabel } from "@/lib/venueKindFilters";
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
  const index = buildMapSearchIndex(cities, packs);
  const labelKey = (venue: (typeof index.venues)[number]) =>
    `${venue.cityId}\u0000${venue.name}\u0000${venueKindLabel(venue.venueKind)}\u0000${venue.area}`;
  const labelCounts = new Map<string, number>();
  for (const venue of index.venues) {
    const key = labelKey(venue);
    labelCounts.set(key, (labelCounts.get(key) ?? 0) + 1);
  }
  const prepared = {
    ...index,
    venues: index.venues.map((venue) => {
      const { postcode, ...base } = venue;
      return {
        ...base,
        ...((labelCounts.get(labelKey(venue)) ?? 0) > 1 && postcode ? { postcode } : {}),
        searchNames: prepareMapSearchNames(venueSearchNames(venue)),
        searchArea: normaliseMapSearchText(venue.area),
      };
    }),
  };
  await writeFile(join(process.cwd(), "public/data/map-search-index.json"), JSON.stringify(prepared));
}

void main();
