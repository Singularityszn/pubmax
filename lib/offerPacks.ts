import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { offerPackOf, type OfferPack, type PubDeals } from "@/lib/offerPackAddress";
import { discardBody } from "@/lib/responseBody";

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
