"use client";

import { useEffect, useState } from "react";
import { lazyPanel } from "@/components/map/lazyPanel";
import { readPubDeals } from "@/lib/offerPacks";
import { readOfferVenueIds, settledOfferVenueIds } from "@/lib/offerVenueIds";

const loadSchedule = () => import("./PubHappyHour").then(({ PubHappyHour }) => ({ default: PubHappyHour }));
const Schedule = lazyPanel<{ venueId: string; listed: true }>(loadSchedule, "Couldn't load drink deals.");
// Without the list, the pub may have no deal, so a failure here says nothing.
const UnlistedSchedule = lazyPanel<{ venueId: string }>(loadSchedule, () => null);

// Most pubs publish no deal, so the ID list decides whether the sheet reads
// the pub's pack. With no list, the pack answers for itself.
export function PubHappyHour({ venueId, enabled = true }: { venueId: string; enabled?: boolean }) {
  const [ids, setIds] = useState(settledOfferVenueIds);
  useEffect(() => {
    let active = true;
    void readOfferVenueIds().then((read) => { if (active) setIds(read); });
    return () => { active = false; };
  }, []);
  const shown = enabled && ids !== undefined && (!ids || ids.includes(venueId));
  // The pack travels beside the schedule's code, not after it.
  useEffect(() => {
    if (shown) void readPubDeals(venueId);
  }, [shown, venueId]);
  if (!shown) return null;
  return ids ? <Schedule key={venueId} venueId={venueId} listed /> : <UnlistedSchedule key={venueId} venueId={venueId} />;
}
