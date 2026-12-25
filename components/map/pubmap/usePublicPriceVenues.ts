"use client";

import type { CityId } from "@/lib/cities";
import type { PintDrop } from "@/lib/pintDropShared";
import { useMemo } from "react";
import { mergeVenueDrops, type SummaryDrop, type Venue } from "@/lib/venues";
import { mergePriceUpdates, type PriceUpdate } from "@/lib/priceUpdates";
import { venueUpdateKey } from "@/lib/pubMap";

type MapDrop = SummaryDrop & Pick<PintDrop, "id" | "status" | "visibility">;

/** The map's venues with their merged prices. */
export function usePublicPriceVenues(
  baseVenues: Venue[],
  drops: Map<string, MapDrop[]>,
  priceUpdates: PriceUpdate[],
  cityId: CityId,
): Venue[] {
  return useMemo(() => {
    const venues = mergeVenueDrops(baseVenues, drops);
    if (cityId !== "london" || priceUpdates.length === 0) return venues;
    return mergePriceUpdates(venues, priceUpdates, venueUpdateKey);
  }, [baseVenues, drops, priceUpdates, cityId]);
}
