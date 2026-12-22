import "server-only";

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { getCity } from "@/lib/cities";
import { searchMapSearchIndex, type MapSearchIndex, type MapSearchIndexResult } from "@/lib/mapSearchIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { venueMapUrl } from "@/lib/venueMapUrl";

export type OpeningSearchRow = { name: string; area: string; qualifier?: string; href: string };

let openingIndex: Promise<MapSearchIndex> | undefined;

export async function readMapSearchIndex(): Promise<MapSearchIndex> {
  const path = join(/* turbopackIgnore: true */ process.cwd(), "public", "data", "map-search-index.json");
  return JSON.parse(await readFile(path, "utf8")) as MapSearchIndex;
}

async function readOpeningIndex(): Promise<MapSearchIndex> {
  const index = await readMapSearchIndex();
  const venues = index.venues?.filter((venue) => venue.cityId === "london" && isPubVenueKind(venue.venueKind));
  if (!venues?.length) throw new Error("The London map search index is empty.");
  const london = getCity("london");
  return { cities: [{ id: london.id, name: london.displayName }], venues };
}

/** The London pubs, read once per server. A failed read is not kept. */
export function loadOpeningIndex(): Promise<MapSearchIndex> {
  openingIndex ??= readOpeningIndex().catch((error: unknown) => {
    openingIndex = undefined;
    throw error;
  });
  return openingIndex;
}

/** Pub rows for a search box. Same-named pubs in one area carry a street or postcode. */
export function openingVenueRows(matches: readonly MapSearchIndexResult[]): (OpeningSearchRow & { id: string; hasPintPrice?: boolean })[] {
  const venues = matches.filter((match) => match.kind === "venue");
  const labels = Map.groupBy(venues, ({ name, area }) => `${name}\u0000${area}`);
  return venues.map(({ id, name, area, street, postcode, hasPintPrice }) => {
    const qualifier = labels.get(`${name}\u0000${area}`)!.length > 1 ? street ?? postcode : undefined;
    return { id, name, area, href: venueMapUrl(id), ...(hasPintPrice ? { hasPintPrice } : {}), ...(qualifier ? { qualifier } : {}) };
  });
}

/** Pubs by name or area for the app's own phone search, until its full index arrives. */
export async function searchOpeningMap(query: string) {
  const matches = searchMapSearchIndex(await loadOpeningIndex(), query, 6, { preferPints: true });
  return openingVenueRows(matches).map(({ name, area, qualifier, href, hasPintPrice }) =>
    ({ name, area, ...(qualifier ? { qualifier } : {}), ...(hasPintPrice ? { hasPintPrice } : {}), href }));
}
