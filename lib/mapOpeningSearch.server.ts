import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getCity } from "@/lib/cities";
import { buildMapSearchIndex, searchMapSearchIndex, type MapSearchIndex } from "@/lib/mapSearchIndex";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";
import type { SlimVenue } from "@/lib/venuesSlim";

let openingIndex: Promise<MapSearchIndex> | undefined;

async function loadOpeningIndex(): Promise<MapSearchIndex> {
  const path = join(/* turbopackIgnore: true */ process.cwd(), "public", "data", "venues_slim.json");
  const rows = rowsFromSlimPayload(JSON.parse(await readFile(path, "utf8")), null) as SlimVenue[] | null;
  if (!rows?.length) throw new Error("The London map search index is empty.");
  const london = getCity("london");
  return buildMapSearchIndex([london], [{
    cityId: london.id,
    venues: rows.filter((venue) => isPubVenueKind(venue.kind)).map((venue) => ({
      id: venue.id,
      name: venue.name,
      sourceName: venue.sourceName,
      area: venueAreaLabel({ locality: venue.locality, primaryBorough: venue.borough }),
    })),
  }]);
}

export async function searchOpeningMap(query: string) {
  openingIndex ??= loadOpeningIndex().catch((error: unknown) => {
    openingIndex = undefined;
    throw error;
  });
  return searchMapSearchIndex(await openingIndex, query, 6)
    .filter((match) => match.kind === "venue")
    .map(({ id, name, area }) => ({ name, area, href: venueMapUrl(id) }));
}
