import { haversineKm } from "@/lib/haversine";
import type { Venue } from "@/lib/venues";
import { LONGEST_SHOWN_WALK_KM } from "@/lib/walkMinutes";

// The n venue ids closest to (lat, lng), nearest first. Deterministic, pure,
// safe on empty input; n is clamped to [0, venues.length].
export function nearestVenueIds(
  lat: number,
  lng: number,
  venues: readonly Pick<Venue, "id" | "latitude" | "longitude">[],
  n: number,
  farthestKm = Infinity,
): string[] {
  const take = Math.max(0, Math.min(Math.floor(n), venues.length));
  if (take === 0) return [];
  return venues
    .map((venue) => ({
      id: venue.id,
      km: haversineKm([lng, lat], [venue.longitude, venue.latitude]),
    }))
    .filter((entry) => entry.km <= farthestKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, take)
    .map((entry) => entry.id);
}

/** The first `n` pubs of a crawl from where the reader stands. None is farther than the longest walk the app shows. */
export function crawlVenueIdsNear(...[lat, lng, venues, n]: Parameters<typeof nearestVenueIds>): string[] {
  return nearestVenueIds(lat, lng, venues, n, LONGEST_SHOWN_WALK_KM);
}

/** Why a crawl from here has no first stop: the reader's filters hide our pubs, or we hold none here to plan with. */
export function noCrawlNearCopy(lat: number, lng: number, everyPub: Parameters<typeof nearestVenueIds>[2]): string {
  return crawlVenueIdsNear(lat, lng, everyPub, 1).length > 0
    ? "Nothing within reach matches those filters. Loosen one and the map fills back up."
    : "We don’t plan crawls here yet. Any pubs near you are on the map.";
}

/**
 * Pubs worth framing around a granted user location.
 *
 * Prefer every pub inside the local radius, capped so a dense city centre does
 * not turn back into an unreadable all-city cloud. Sparse areas are topped up
 * with the nearest pubs, up to `farthestKm`, so the camera has something useful to show.
 */
export function nearbyVenuesForMap(
  lat: number,
  lng: number,
  venues: Venue[],
  options: { radiusKm?: number; minCount?: number; maxCount?: number; farthestKm?: number } = {},
): Venue[] {
  const radiusKm = Math.max(0.25, options.radiusKm ?? 3);
  const minCount = Math.max(1, Math.floor(options.minCount ?? 6));
  const maxCount = Math.max(minCount, Math.floor(options.maxCount ?? 40));
  const farthestKm = options.farthestKm ?? Infinity;
  const ranked = venues
    .map((venue) => ({
      venue,
      km: haversineKm([lng, lat], [venue.longitude, venue.latitude]),
    }))
    .filter((entry) => entry.km <= farthestKm)
    .sort((a, b) => a.km - b.km);
  const withinRadius = ranked.filter((entry) => entry.km <= radiusKm);
  const count = Math.min(maxCount, Math.max(minCount, withinRadius.length));
  return ranked.slice(0, count).map((entry) => entry.venue);
}
