import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

import { builtStopsAskedAfter, builtStopsNeedingHydration } from "@/lib/pubMap";
import { warmVenueDetail, type VenueDetailLookupResult } from "@/lib/warmVenueDetail";
import type { Venue } from "@/lib/venues";

import { poundFigureFor } from "@/lib/formatGbp";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { slimVenueToPin } from "@/lib/slimPins";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { fetchUkBasePubById } from "./useUkBaseStreaming";

async function restoreStop(id: string): Promise<VenueDetailLookupResult> {
  if (!isUkBaseId(id)) return warmVenueDetail(id);
  const { pub, failure } = await fetchUkBasePubById(id);
  if (failure === "unavailable") return { status: "failed" };
  if (!pub || pub.id !== id || pub.unnamed || !isPublicRankablePub(pub)) return { status: "missing" };
  const venue = slimVenueToPin({
    id, name: pub.name, lat: pub.lat, lng: pub.lng, kind: pub.kind, borough: "",
    // A route sums pounds. An Irish stop joins it with no price.
    cheapestPrice: pub.listedPint ? poundFigureFor(id, pub.listedPint[0] / 100) : null,
    priceObservedAt: pub.listedPint?.[1],
  });
  return { status: "found", venue: { ...venue, address: pub.address } };
}

export function useBuiltRouteHydration({
  venueDataReady, builtIds, venueById, setDetailById,
}: {
  venueDataReady: boolean;
  builtIds: string[];
  venueById: ReadonlyMap<string, Venue>;
  setDetailById: Dispatch<SetStateAction<Map<string, Venue>>>;
}) {
  const askedIds = useRef(new Set<string>());
  const [settledIds, setSettledIds] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const requestedIds = builtStopsNeedingHydration({ venueDataReady, builtIds, venueById, askedIds: askedIds.current });
    if (requestedIds.length === 0) return;
    requestedIds.forEach((id) => askedIds.current.add(id));
    void Promise.all(requestedIds.map(async (id) => ({ id, result: await restoreStop(id) }))).then((results) => {
      setSettledIds((current) => builtStopsAskedAfter(current, results.map(({ id, result }) => ({ id, status: result.status }))));
      const hydrated = results.map(({ result }) => result.status === "found" ? result.venue : null)
        .filter((venue): venue is Venue => venue !== null);
      if (hydrated.length === 0) return;
      setDetailById((current) => {
        const next = new Map(current);
        for (const venue of hydrated) next.set(venue.id, venue);
        return next;
      });
    });
  }, [builtIds, setDetailById, venueById, venueDataReady]);
  return settledIds;
}
