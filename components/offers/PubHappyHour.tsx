"use client";

import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { PubOffers } from "./OfferWindow";

// The map opens any pub, so this chunk carries every offer. Load it lazily.
export function PubHappyHour({ venueId }: { venueId: string }) {
  const pub = publishedOffers.find((offer) => offer.venueId === venueId);
  return <PubOffers key={venueId} pub={pub} branch={untimedBranchOffers(venueId)} />;
}
