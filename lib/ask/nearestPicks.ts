import { comparablePint } from "@/lib/comparablePint.mjs";
import { parseConciergeIntent } from "@/lib/concierge/intent";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import { formatGbp } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";

/** How far round a named place, or the reader, a pub still counts as near it. */
const PLACE_RADIUS_KM = 1.5;

export function withinPlace(place: { lat: number; lng: number }, venue: ConciergeVenue): boolean {
  return haversineKm([place.lng, place.lat], [venue.lng, venue.lat]) <= PLACE_RADIUS_KM;
}

/** "near me" reads as an area called "me", so a reader's ask keeps no area. */
export async function askIntent(query: string, nearReader: boolean): ReturnType<typeof parseConciergeIntent> {
  const parsed = await parseConciergeIntent(query, { skipModel: true });
  return nearReader ? { ...parsed, intent: { ...parsed.intent, area: undefined } } : parsed;
}

export const WITHIN_READER_WALK = "within a 20 minute walk of you";

/**
 * What stands out among pubs ranked by distance, from the records alone. Chats
 * keep this line, so near the reader it never says which pub is closest.
 */
export function nearestPicksLine(venues: readonly ConciergeVenue[], placeName: string | null): string {
  const [closest] = venues;
  if (!closest || venues.length < 2) return "";
  const priced = venues.flatMap((venue) => {
    const price = comparablePint(venue);
    return price === null ? [] : [{ venue, price }];
  });
  const lead = placeName ? `${closest.name} is closest to ${placeName}` : "";
  if (priced.length < 2) return lead && `${lead}.`;
  const cheapest = priced.reduce((best, row) => (row.price < best.price ? row : best));
  const price = `the cheapest of these at ${formatGbp(cheapest.price)}.`;
  return lead && cheapest.venue.id === closest.id
    ? `${lead} and ${price}`
    : `${lead && `${lead}. `}${cheapest.venue.name} is ${price}`;
}
