import { comparablePint } from "@/lib/comparablePint.mjs";
import { haversineKm } from "@/lib/haversine";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import type { SlimVenue } from "@/lib/venuesSlim";

const MAX_DISTANCE_METRES = 1000;

export function nearbyCoffeePint(cafe: { lat: number; lng: number }, venue: SlimVenue) {
  const price = comparablePint(venue);
  if (venue.retired || !isPublicRankablePub(venue) || price === null) return null;
  const distanceMetres = haversineKm([cafe.lng, cafe.lat], [venue.lng, venue.lat]) * 1000;
  if (!Number.isFinite(distanceMetres) || distanceMetres > MAX_DISTANCE_METRES) return null;
  return { venue, distanceMetres, pintPence: Math.round(price * 100) };
}

export function coffeePintPairings(
  cafe: { lat: number; lng: number }, coffeePence: number, budgetPence: number,
  venues: readonly SlimVenue[],
) {
  return venues.flatMap((venue) => {
    const pint = nearbyCoffeePint(cafe, venue);
    if (!pint || !venue.cheapestPint?.trim()) return [];
    const totalPence = coffeePence + pint.pintPence;
    return totalPence > budgetPence ? [] : [{ ...pint, totalPence }];
  }).sort((a, b) => a.distanceMetres - b.distanceMetres || a.totalPence - b.totalPence || a.venue.name.localeCompare(b.venue.name)).slice(0, 5);
}
