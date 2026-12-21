import "server-only";

import { pintObservationTime } from "@/lib/comparablePint.mjs";
import type { DrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding";
import type { PubComparisonResultVenue } from "@/lib/pubComparison";
import { loadPubComparison, PubComparisonReadError } from "@/lib/pubComparison.server";
import { venueStreetLabel } from "@/lib/routeStops";
import { STREET_ROUND_ORDER, STREET_ROUND_PLACES, type StreetRound } from "@/lib/streetRound.server";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { isValidLngLat } from "@/lib/walkRoute";

async function roundPub(pub: PubComparisonResultVenue, landing: DrinkBrandPlaceLanding, street: string) {
  const evidence = pub.items[0]?.evidence;
  if (pub.readUnavailable || pub.totalPence === null || !evidence?.date || pintObservationTime(evidence.date) === null) return null;
  if (pub.borough !== landing.areaName || venueStreetLabel(pub.address ?? "")?.replace(/ St$/, " Street") !== street) return null;
  // The comparison also reads the UK bundle, which can cover pubs outside the ranked list.
  const row = landing.rows.find((entry) => entry.venueId === pub.id);
  if (row && Math.round(row.priceGbp * 100) !== evidence.pricePence) return null;
  const lookup = await lookupCanonicalVenue(pub.id);
  if (lookup.status !== "found" || lookup.canonicalId !== pub.id) return null;
  const { lat: latitude, lng: longitude } = lookup.venue;
  if (!isValidLngLat([longitude, latitude])) return null;
  return { id: pub.id, name: pub.name, latitude, longitude,
    pricePence: evidence.pricePence, totalPence: pub.totalPence, date: evidence.date };
}

export async function buildStreetRound(landing: DrinkBrandPlaceLanding): Promise<StreetRound | null> {
  if (landing.kind !== "borough" || landing.brandSlug !== "guinness") return null;
  const pair = STREET_ROUND_PLACES.find(({ borough }) => borough === landing.placeSlug);
  if (!pair) return null;
  const { street, ids } = pair;
  try {
    const { venues } = await loadPubComparison({ venueIds: [...ids], order: [STREET_ROUND_ORDER] });
    const [first, second] = venues;
    if (first?.id !== ids[0] || second?.id !== ids[1]) return null;
    const [a, b] = await Promise.all([roundPub(first, landing, street), roundPub(second, landing, street)]);
    if (!a || !b) return null;
    return { street, quantity: STREET_ROUND_ORDER.quantity, drinkLabel: STREET_ROUND_ORDER.drinkLabel,
      venues: [a, b], differencePence: Math.abs(a.totalPence - b.totalPence) };
  } catch (error) {
    if (error instanceof PubComparisonReadError) return null;
    throw error;
  }
}
