"use client";

import { createContext, useContext, type ReactNode } from "react";
import { lazyPanel } from "@/components/map/lazyPanel";

const OfferIds = createContext<readonly string[] | null>(null);
const Schedule = lazyPanel<{ venueId: string }>(
  () => import("./PubHappyHour").then(({ PubHappyHour }) => ({ default: PubHappyHour })),
  "Couldn't load drink deals.",
);

// The map needs only the venue IDs to tell whether a sheet needs the schedules.
export function MapOfferIndex({ ids, children }: { ids: readonly string[]; children: ReactNode }) {
  return <OfferIds value={ids}>{children}</OfferIds>;
}

export function PubHappyHour({ venueId, enabled = true }: { venueId: string; enabled?: boolean }) {
  const ids = useContext(OfferIds);
  if (!enabled || (ids && !ids.includes(venueId))) return null;
  return <Schedule key={venueId} venueId={venueId} />;
}
