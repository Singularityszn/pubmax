import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getCity } from "@/lib/cities";
import { buildMapSearchIndex, mapSearchPostcode, searchMapSearchIndex, type MapSearchIndex } from "@/lib/mapSearchIndex";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { SlimVenue } from "@/lib/venuesSlim";

let openingIndex: Promise<MapSearchIndex> | undefined;

async function loadOpeningIndex(): Promise<MapSearchIndex> {
  const path = join(/* turbopackIgnore: true */ process.cwd(), "public", "data", "venues_slim.json");
  const rows = rowsFromSlimPayload(JSON.parse(await readFile(path, "utf8"))) as SlimVenue[] | null;
  if (!rows?.length) throw new Error("The London map search index is empty.");
  const london = getCity("london");
  return buildMapSearchIndex([london], [{
    cityId: london.id,
    venues: rows.filter((venue) => isPubVenueKind(venue.kind)).map((venue) => ({
      id: venue.id,
      name: venue.name,
      sourceName: venue.sourceName,
      area: venueAreaLabel({ locality: venue.locality, primaryBorough: venue.borough }),
      postcode: mapSearchPostcode(venue.filterHints?.searchText),
    })),
  }]);
}

export async function searchOpeningMap(query: string) {
  openingIndex ??= loadOpeningIndex().catch((error: unknown) => {
    openingIndex = undefined;
    throw error;
  });
  const matches = searchMapSearchIndex(await openingIndex, query, 6)
    .filter((match) => match.kind === "venue")
    .map(({ id, name, area, postcode }) => ({ name, area, postcode, href: venueMapUrl(id) }));
  const labelCounts = new Map<string, number>();
  for (const match of matches) {
    const label = `${match.name}\u0000${match.area}`;
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }
  return matches.map(({ name, area, postcode, href }) => ({
    name,
    area,
    ...(labelCounts.get(`${name}\u0000${area}`)! > 1 && postcode ? { postcode } : {}),
    href,
  }));
}
