import "server-only";

import type { LocalOffer } from "@/lib/localOffers";
import { lookupUkBasePubs } from "@/lib/ukBaseIndex";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

export type OfferPlace = Pick<LocalOffer, "name" | "lat" | "lng">;

/**
 * The open, named places behind these ids. An id with no such place is left out. THROWS when a list cannot answer.
 * A drinker's report is kept for a pub only, as the price gate takes one for a pub only. What a place's own approved
 * operator sent is kept for any kind: the claim gate alone decides which kinds run a business page.
 */
export async function offerPlaces(ids: string[], from: "reports" | "operators"): Promise<Map<string, OfferPlace>> {
  const found = new Map<string, OfferPlace>();
  const base = ids.filter(isUkBaseId);
  if (base.length) {
    for (const [id, result] of await lookupUkBasePubs(base)) {
      if (result.status === "unavailable") throw new Error("Pub list unavailable.");
      if (result.status === "ready" && !result.pub.unnamed) found.set(id, result.pub);
    }
  }
  for (const id of ids) {
    if (isUkBaseId(id) || isVerifiedClosedVenue(id)) continue;
    const result = await lookupCanonicalVenue(id);
    if (result.status === "unavailable") throw new Error("Venue list unavailable.");
    if (result.status === "found" && !result.venue.retired && (from === "operators" || isPubVenueKind(result.venue.kind))) {
      found.set(id, result.venue);
    }
  }
  return found;
}
