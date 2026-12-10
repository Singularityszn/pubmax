import { haversineKm } from "@/lib/haversine";
import type { OpenCrawlListing } from "@/lib/openCrawl";
import type { WhatsOnRow } from "@/lib/whatsOn";

export type TonightPick = {
  key: string;
  at: string;
  listing?: WhatsOnRow;
  crawl?: OpenCrawlListing;
  mate: boolean;
};
export type LocatedTonightPick = TonightPick & { distanceKm: number | null };
export type TonightPlace = { id: string; lat: number; lng: number };
export const TONIGHT_NEAR_KM = 3;

export function rankTonightPicks(
  picks: readonly TonightPick[],
  center: [number, number] | null,
  venues: readonly TonightPlace[],
): LocatedTonightPick[] {
  const points = new Map(venues.map((venue) => [venue.id, venue]));
  return picks.map((pick) => {
    const id = pick.crawl?.meetingVenueId ?? pick.listing?.venueId;
    const venue = id ? points.get(id) : undefined;
    const distanceKm = center && venue && Number.isFinite(venue.lat) && Number.isFinite(venue.lng)
      ? haversineKm(center, [venue.lng, venue.lat]) : null;
    return { ...pick, distanceKm };
  }).sort((a, b) => Number(b.mate) - Number(a.mate)
    || (center ? (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) : 0)
    || (Date.parse(a.at) || Number.MAX_SAFE_INTEGER) - (Date.parse(b.at) || Number.MAX_SAFE_INTEGER)
    || a.key.localeCompare(b.key));
}

export function tonightDistanceLine(distanceKm: number | null): string | undefined {
  return distanceKm === null ? undefined : `${distanceKm.toFixed(1)} km from destination, straight-line`;
}

export function tonightPickGroup(pick: LocatedTonightPick, hasDestination: boolean): string {
  if (pick.mate) return "Mates’ nights";
  if (!hasDestination) return "What’s on";
  if (pick.distanceKm === null) return "Distance not checked";
  return pick.distanceKm <= TONIGHT_NEAR_KM ? "Near your destination" : "Further away";
}
