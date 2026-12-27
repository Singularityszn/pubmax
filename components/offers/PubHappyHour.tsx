"use client";

import { useEffect, useState } from "react";
import type { PubDeals } from "@/lib/offerPackAddress";
import { readPubDeals, settledPubDeals } from "@/lib/offerPacks";
import { PubOffers } from "./OfferWindow";

// The pub's own pack answers, so this chunk carries no offer.
export function PubHappyHour({ venueId, listed }: { venueId: string; listed?: boolean }) {
  const [read, setRead] = useState<{ venueId: string; deals: PubDeals | null }>();
  useEffect(() => {
    let active = true;
    void readPubDeals(venueId).then((deals) => { if (active) setRead({ venueId, deals }); });
    return () => { active = false; };
  }, [venueId]);
  // An answer for the last pub never shows under this one.
  const deals = read?.venueId === venueId ? read.deals : settledPubDeals(venueId);
  // A listed pub has a deal, so its panel reports a pack that cannot be read.
  if (deals === null && listed) throw new Error("The pub's drink deals could not be read.");
  return deals ? <PubOffers key={venueId} pub={deals.pub} branch={deals.branch} /> : null;
}
