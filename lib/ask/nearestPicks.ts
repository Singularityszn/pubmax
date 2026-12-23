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
 * What stands out among pubs ranked by distance, from the records alone. The
 * reader's position is rounded, so their closest pub is only "about" that.
 */
export function nearestPicksLine(venues: readonly ConciergeVenue[], placeName: string | null): string {
  const [closest] = venues;
  if (!closest || venues.length < 2) return "";
  const priced = venues.flatMap((venue) => {
    const price = comparablePint(venue);
    return price === null ? [] : [{ venue, price }];
  });
  const lead = `${closest.name} is ${placeName ? `closest to ${placeName}` : "about the closest"}`;
  if (priced.length < 2) return `${lead}.`;
  const cheapest = priced.reduce((best, row) => (row.price < best.price ? row : best));
  return cheapest.venue.id === closest.id
    ? `${lead} and the cheapest of these at ${formatGbp(cheapest.price)}.`
    : `${lead}. ${cheapest.venue.name} is the cheapest of these at ${formatGbp(cheapest.price)}.`;
}

/** Where each pub stands for the asked mood, with the reasons it fits. */
export function moodRanks(ranked: readonly { venue: ConciergeVenue; reasons: string[] }[]): Map<string, { index: number; reasons: string[] }> {
  return new Map(ranked.map((row, index) => [row.venue.id, { index, reasons: row.reasons }]));
}
