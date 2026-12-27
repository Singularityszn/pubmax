import type { UntimedBranchOffers } from "@/lib/branchSpecialOffers";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import type { PubOffer } from "@/lib/operatorOffers";
import { discardBody } from "@/lib/responseBody";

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

const settled = new Map<number, OfferPack>();
const pending = new Map<number, Promise<OfferPack | null>>();

/** A pub's deals once its pack has been read. Undefined until then. */
export function settledPubDeals(venueId: string): PubDeals | undefined {
  const pack = settled.get(offerPackOf(venueId));
  return pack && (pack[venueId] ?? {});
}

// scripts/build_offer_packs.mjs writes the packs. A failed read is forgotten, so the next sheet asks again.
/** A pub's deals, or null when its pack cannot be read. */
export function readPubDeals(venueId: string): Promise<PubDeals | null> {
  const index = offerPackOf(venueId);
  let read = pending.get(index);
  if (!read) {
    read = fetch(`/data/offers/${index}.json?v=${encodeURIComponent(MAP_DATA_REVISION)}`)
      .then(async (response) => {
        if (!response.ok) {
          discardBody(response);
          return null;
        }
        const pack: unknown = await response.json();
        return pack && typeof pack === "object" && !Array.isArray(pack) ? (pack as OfferPack) : null;
      })
      .catch(() => null)
      .then((pack) => {
        if (pack) settled.set(index, pack);
        else pending.delete(index);
        return pack;
      });
    pending.set(index, read);
  }
  return read.then((pack) => pack && (pack[venueId] ?? {}));
}
