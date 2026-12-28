import type { UntimedBranchOffers } from "@/lib/branchSpecialOffers";
import type { PubOffer } from "@/lib/operatorOffers";

/** One pub's deals as its sheet shows them. A pub with no deal has neither part. */
export type PubDeals = { pub?: PubOffer; branch?: UntimedBranchOffers };
export type OfferPack = Record<string, PubDeals>;

// The service worker keeps 350 data files, and the map's cells share them.
// A file for each pub would spend one of those on every deal a person opens.
export const OFFER_PACK_COUNT = 64;

/** The pack that holds a pub's deals. The build and the sheet both ask here, by venue ID. */
export function offerPackOf(venueId: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < venueId.length; index++) {
    hash = Math.imul(hash ^ venueId.charCodeAt(index), 0x01000193);
  }
  return (hash >>> 0) % OFFER_PACK_COUNT;
}
