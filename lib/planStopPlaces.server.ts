import "server-only";

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { CITIES, DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import { loadShippedVenueRows } from "@/lib/concierge/venues.server";
import { cultureWaypointPois } from "@/lib/cultureCrawl.server";
import { OPEN_PLAN_PLACE_PREFIX } from "@/lib/openSocialCrew";
import { proxiedVenueImageUrl } from "@/lib/venueImages";
import { getPricedVenues } from "@/lib/venuePriceIndex";

type PlanStopPlace = { point: [number, number] | null; photo: string | null };
type VenuePoint = { id?: unknown; lat?: unknown; lng?: unknown };

const CITY_ORDER = [DEFAULT_CITY_ID, ...(Object.keys(CITIES) as CityId[]).filter((city) => city !== DEFAULT_CITY_ID)];

/** The raw rows, so a pub that closed after the night keeps its place. */
async function listedPoints(ids: ReadonlySet<string>): Promise<Map<string, [number, number]>> {
  const points = new Map<string, [number, number]>();
  for (const city of CITY_ORDER) {
    if (points.size === ids.size) break;
    for (const { id, lat, lng } of await loadShippedVenueRows(city) as VenuePoint[]) {
      if (typeof id === "string" && ids.has(id) && Number.isFinite(lat) && Number.isFinite(lng)) {
        points.set(id, [lng as number, lat as number]);
      }
    }
  }
  return points;
}

/** A pub's photo by its venue id, never by its name. A failed read costs the photos only. */
async function listedPhotos(ids: ReadonlySet<string>): Promise<Map<string, string>> {
  const venues = await getPricedVenues().catch(() => []);
  return new Map(venues.flatMap(({ id, imageUrl }) => {
    const photo = ids.has(id) ? proxiedVenueImageUrl(imageUrl) : "";
    return photo ? [[id, photo] as const] : [];
  }));
}

/** Where the shipped listings place each stop, and the photo they hold of it. */
export async function planStopPlaces(venueIds: readonly string[]): Promise<ReadonlyMap<string, PlanStopPlace>> {
  if (venueIds.length === 0) return new Map();
  const pubs = venueIds.filter((id) => !id.startsWith(OPEN_PLAN_PLACE_PREFIX));
  const canonical = new Set(pubs.map(canonicalBundledVenueId));
  const [points, photos] = await Promise.all([listedPoints(canonical), listedPhotos(canonical)]);
  return new Map(venueIds.map((id): [string, PlanStopPlace] => {
    if (id.startsWith(OPEN_PLAN_PLACE_PREFIX)) {
      const poi = cultureWaypointPois(DEFAULT_CITY_ID).find((entry) => `${OPEN_PLAN_PLACE_PREFIX}${entry.id}` === id);
      return [id, { point: poi?.coordinates ?? null, photo: null }];
    }
    const venueId = canonicalBundledVenueId(id);
    return [id, { point: points.get(venueId) ?? null, photo: photos.get(venueId) ?? null }];
  }));
}
