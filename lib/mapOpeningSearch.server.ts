import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getCity } from "@/lib/cities";
import { searchMapSearchIndex, type MapSearchIndex } from "@/lib/mapSearchIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";

let openingIndex: Promise<MapSearchIndex> | undefined;

export async function readMapSearchIndex(): Promise<MapSearchIndex> {
  const path = join(/* turbopackIgnore: true */ process.cwd(), "public", "data", "map-search-index.json");
  return JSON.parse(await readFile(path, "utf8")) as MapSearchIndex;
}

async function loadOpeningIndex(): Promise<MapSearchIndex> {
  const index = await readMapSearchIndex();
  const venues = index.venues?.filter((venue) => venue.cityId === "london" && isPubVenueKind(venue.venueKind));
  if (!venues?.length) throw new Error("The London map search index is empty.");
  const london = getCity("london");
  return { cities: [{ id: london.id, name: london.displayName }], venues };
}

export async function searchOpeningMap(query: string) {
  openingIndex ??= loadOpeningIndex().catch((error: unknown) => {
    openingIndex = undefined;
    throw error;
  });
  const matches = searchMapSearchIndex(await openingIndex, query, 6)
    .filter((match) => match.kind === "venue")
    .map(({ id, name, area, street, postcode }) => ({ name, area, qualifier: street ?? postcode, href: venueMapUrl(id) }));
  const labelCounts = new Map<string, number>();
  for (const match of matches) {
    const label = `${match.name}\u0000${match.area}`;
    labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  }
  return matches.map(({ name, area, qualifier, href }) => ({
    name,
    area,
    ...(labelCounts.get(`${name}\u0000${area}`)! > 1 && qualifier ? { qualifier } : {}),
    href,
  }));
}
