import { cityForPoint } from "@/lib/cityBounds.mjs";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { haversineKm } from "@/lib/haversine";
import { londonNightServiceDate } from "@/lib/nightServiceDay";
import { vibesListingPriority } from "@/lib/vibesListingPresentation";
import type { OpenCrawlListing } from "@/lib/openCrawl";
import { compareListingStartState } from "@/lib/listingTiming";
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
  destinationCity: string | null = null,
  now: number = Date.now(),
): LocatedTonightPick[] {
  const points = new Map(venues.map((venue) => [venue.id, venue]));
  // A run that began on an earlier day and is still on counts as tonight.
  const today = londonNightServiceDate(now).toISOString();
  const serviceDay = (time: number) => {
    const day = Number.isFinite(time) ? londonNightServiceDate(time).toISOString() : "9999-99-99";
    return day < today ? today : day;
  };
  return picks.map((pick) => {
    const id = pick.crawl?.meetingVenueId ?? pick.listing?.venueId;
    const venue = id ? points.get(id) : undefined;
    const lat = venue?.lat ?? pick.listing?.lat;
    const lng = venue?.lng ?? pick.listing?.lng;
    const position = typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    const distanceKm = center && position ? haversineKm(center, [position.lng, position.lat]) : null;
    const city = (position && cityForPoint(position.lat, position.lng)) || (id && cityIdFromVenueId(id)) || "london";
    return { ...pick, distanceKm, city };
  }).filter((pick) => !destinationCity || pick.city === destinationCity).sort((a, b) => {
    const aTime = Date.parse(a.at);
    const bTime = Date.parse(b.at);
    return serviceDay(aTime).localeCompare(serviceDay(bTime))
    || compareListingStartState(a.listing ?? {}, b.listing ?? {}, now) || Number(b.mate) - Number(a.mate)
    || (a.listing ? vibesListingPriority(a.listing) : 0) - (b.listing ? vibesListingPriority(b.listing) : 0)
    || (center ? (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) : 0)
    || (Number.isFinite(aTime) ? aTime : Number.MAX_SAFE_INTEGER) - (Number.isFinite(bTime) ? bTime : Number.MAX_SAFE_INTEGER)
    || a.key.localeCompare(b.key);
  });
}

export function tonightDistanceLine(distanceKm: number | null): string | undefined {
  return distanceKm === null ? undefined : `${distanceKm.toFixed(distanceKm < 9.95 ? 1 : 0)} km from destination, straight-line`;
}

export function tonightPickGroup(pick: LocatedTonightPick, hasDestination: boolean): string {
  if (pick.mate) return "Mates’ nights";
  if (!hasDestination) return "What’s on";
  if (pick.distanceKm === null) return "More nights";
  return pick.distanceKm <= TONIGHT_NEAR_KM ? "Near your destination" : "Further away";
}
