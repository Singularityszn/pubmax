"use client";

import { useEffect, useRef, useState } from "react";
import { startMapLoadTiming } from "@/lib/mapLoadTiming";
import type { Venue } from "@/lib/venues";

type TimedVenue = Pick<Venue, "cheapestPrice" | "latestContributorPrice">;

function pricedCount(venues: readonly TimedVenue[]): number {
  let count = 0;
  for (const venue of venues) {
    if (venue.cheapestPrice !== null || venue.latestContributorPrice !== null) count += 1;
  }
  return count;
}

/**
 * Time this map visit for the field: one `map_load_timing` event when the
 * pins first paint, time out or the visit ends first. The clock starts at the
 * map's first render so marks set by child effects before this one still count.
 * The venue counts are read only when the visit ends.
 */
export function useMapLoadTiming(venues: readonly TimedVenue[]): void {
  const [mountMs] = useState(() =>
    typeof performance === "undefined" ? 0 : performance.now());
  const venuesRef = useRef(venues);
  useEffect(() => {
    venuesRef.current = venues;
  }, [venues]);
  useEffect(
    () => startMapLoadTiming({
      mountMs,
      venueCount: () => venuesRef.current.length,
      pricedVenueCount: () => pricedCount(venuesRef.current),
    }),
    [mountMs],
  );
}
