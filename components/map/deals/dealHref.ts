import { offerSlotKey, type OfferSlot } from "@/lib/operatorOffers";
import { venueMapUrl } from "@/lib/venueMapUrl";

export function dealHref(deal: OfferSlot) {
  const { venueId, lat, lng } = deal.pub;
  return `${venueMapUrl(venueId)}&at=${lat},${lng}&offer=${offerSlotKey(deal)}`;
}
