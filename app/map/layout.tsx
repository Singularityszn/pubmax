import type { ReactNode } from "react";

import { MapPagePaintHold } from "@/components/map/MapPagePaintHold";
import { MapOfferIndex } from "@/components/offers/MapOfferIndex";
import { untimedDealVenueIds } from "@/lib/branchSpecialOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const offerIds = [...new Set([...publishedOffers.map((offer) => offer.venueId), ...untimedDealVenueIds])];

export default function MapLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <MapPagePaintHold />
      <MapOfferIndex ids={offerIds}>{children}</MapOfferIndex>
    </>
  );
}
