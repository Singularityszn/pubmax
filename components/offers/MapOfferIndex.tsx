"use client";

import { useEffect, useState } from "react";
import { lazyPanel } from "@/components/map/lazyPanel";
import { readOfferVenueIds, settledOfferVenueIds } from "@/lib/offerVenueIds";

const loadSchedule = () => import("./PubHappyHour").then(({ PubHappyHour }) => ({ default: PubHappyHour }));
const Schedule = lazyPanel<{ venueId: string }>(loadSchedule, "Couldn't load drink deals.");
// Without the list, the pub may have no deal, so a failure here says nothing.
const UnlistedSchedule = lazyPanel<{ venueId: string }>(loadSchedule, () => null);

// Most pubs publish no deal, so the ID list decides whether the sheet downloads
// the schedules. With no list, the schedules answer for themselves.
export function PubHappyHour({ venueId, enabled = true }: { venueId: string; enabled?: boolean }) {
  const [ids, setIds] = useState(settledOfferVenueIds);
  useEffect(() => {
    let active = true;
    void readOfferVenueIds().then((read) => { if (active) setIds(read); });
    return () => { active = false; };
  }, []);
  if (!enabled || ids === undefined || (ids && !ids.includes(venueId))) return null;
  const Deals = ids ? Schedule : UnlistedSchedule;
  return <Deals key={venueId} venueId={venueId} />;
}
