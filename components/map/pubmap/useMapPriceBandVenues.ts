"use client";

import { useMemo, useSyncExternalStore } from "react";

import { pintPinBucket } from "@/components/map/canvas/pinPrice";
import { filterVenuesByPriceBand, mapPriceBandChoice, subscribeMapPriceBand, type MapPriceBandChoice } from "@/lib/mapPriceBandFilter";
import type { Venue } from "@/lib/venues";

type Signals = ReadonlyMap<string, Parameters<typeof pintPinBucket>[1]>;

/**
 * The map's venues under the chosen price band. A band is a pint band, so it
 * applies only while the pins wear pint colours. `choice` is null when the
 * map cannot offer the band chips. `narrowed` is true while a band is on.
 */
export function useMapPriceBandVenues(
  venues: Venue[],
  pintColours: boolean,
  signals: Signals,
): { venues: Venue[]; choice: MapPriceBandChoice | null; narrowed: boolean } {
  const chosen = useSyncExternalStore(subscribeMapPriceBand, mapPriceBandChoice, () => "all" as const);
  const choice = pintColours ? chosen : null;
  const banded = useMemo(
    () => filterVenuesByPriceBand(venues, choice ?? "all", (venue) => pintPinBucket(venue, signals.get(venue.id))),
    [venues, choice, signals],
  );
  // A base pub has no recorded price, so it cannot answer a band.
  return { venues: banded, choice, narrowed: choice !== null && choice !== "all" };
}
