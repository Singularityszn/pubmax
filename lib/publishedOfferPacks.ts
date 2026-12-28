import { untimedBranchOffers, untimedDealVenueIds } from "@/lib/branchSpecialOffers";
import { OFFER_PACK_COUNT, offerPackOf, type OfferPack, type PubDeals } from "@/lib/offerPackAddress";
import { publishedOffers } from "@/lib/publishedOffers";

// What the build publishes for the map sheet. This module holds every offer, so no browser code imports it.

/** Every pub with a drink deal. */
export const offerVenueIds = [...new Set([...publishedOffers.map((offer) => offer.venueId), ...untimedDealVenueIds])];

function pubDeals(venueId: string): PubDeals {
  const pub = publishedOffers.find((offer) => offer.venueId === venueId);
  const branch = untimedBranchOffers(venueId);
  return { ...(pub && { pub }), ...(branch && { branch }) };
}

/** Each listed pub's whole record, source and check date included, in the pack its venue ID names. */
export function offerPacks(): OfferPack[] {
  const packs: OfferPack[] = Array.from({ length: OFFER_PACK_COUNT }, () => ({}));
  for (const venueId of offerVenueIds) packs[offerPackOf(venueId)]![venueId] = pubDeals(venueId);
  return packs;
}
