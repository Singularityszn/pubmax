import { CHEAPER_NEARBY_KM, CHEAPER_NEARBY_MIN_SAVING } from "@/lib/cheaperNearbyLimits";
import { currencyForVenueId } from "@/lib/formatGbp";
import { haversineKm } from "@/lib/haversine";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import type { Venue } from "@/lib/venues";

// About 5.5 km of latitude. A pub further away is not "nearby" in any sense,
// so the search never reads a price lane for the rest of the city.
const SEARCH_DEGREES = 0.05;

/** A pub's figure for the map's drink, with who said it. */
export type CheaperNearbyEvidence = {
  priceGbp: number;
  drinkLabel?: string;
  servingSize?: string | null;
  namedWine?: boolean;
  /** "drinker report", or the publisher's own name. */
  source: string;
};

export type CheaperNearby = {
  venueId: string;
  name: string;
  evidence: CheaperNearbyEvidence;
  km: number;
  label: "Cheaper nearby";
};

/**
 * The closest pub within walking range that saves at least 20p or 20c on the same drink.
 */
export function cheaperNearbyFor<T extends Pick<Venue, "id" | "name" | "kind" | "latitude" | "longitude">>(
  selected: T,
  venues: readonly T[],
  evidenceFor: (venue: T) => CheaperNearbyEvidence | null,
): CheaperNearby | null {
  if (!isPubVenueKind(selected.kind)) return null;
  const here = evidenceFor(selected);
  if (!here) return null;
  const currency = currencyForVenueId(selected.id);
  let best: CheaperNearby | null = null;
  for (const venue of venues) {
    if (venue.id === selected.id || !isPubVenueKind(venue.kind) || isVerifiedClosedVenue(venue.id)) continue;
    if (Math.abs(venue.latitude - selected.latitude) > SEARCH_DEGREES) continue;
    if (Math.abs(venue.longitude - selected.longitude) > SEARCH_DEGREES * 1.6) continue;
    if (currencyForVenueId(venue.id) !== currency) continue;
    const there = evidenceFor(venue);
    if (!there || Math.round(here.priceGbp * 100) - Math.round(there.priceGbp * 100) < CHEAPER_NEARBY_MIN_SAVING) continue;
    if ((here.namedWine || there.namedWine) && (!here.namedWine || !there.namedWine || !here.servingSize || here.servingSize !== there.servingSize)) continue;
    const km = haversineKm([selected.longitude, selected.latitude], [venue.longitude, venue.latitude]);
    if (!Number.isFinite(km) || km > CHEAPER_NEARBY_KM) continue;
    if (best && (km > best.km || (km === best.km && there.priceGbp >= best.evidence.priceGbp))) continue;
    best = { venueId: venue.id, name: venue.name, evidence: there, km, label: "Cheaper nearby" };
  }
  return best;
}
