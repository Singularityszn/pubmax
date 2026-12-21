import type { ReactNode } from "react";

import { MapPagePaintHold } from "@/components/map/MapPagePaintHold";
import { MapOfferIndex } from "@/components/offers/MapOfferIndex";
import { publishedOffers } from "@/lib/publishedOffers";

const offerIds = publishedOffers.map((offer) => offer.venueId);

export default function MapLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <MapPagePaintHold />
      <MapOfferIndex ids={offerIds}>{children}</MapOfferIndex>
    </>
  );
}
