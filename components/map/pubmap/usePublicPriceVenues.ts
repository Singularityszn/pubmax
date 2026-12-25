"use client";

import type { PintDrop } from "@/lib/pintDropShared";
import { useMemo } from "react";
import { mergeVenueDrops, type SummaryDrop, type Venue } from "@/lib/venues";

type MapDrop = SummaryDrop & Pick<PintDrop, "id" | "status" | "visibility">;

/** The map's venues with their merged prices. */
export function usePublicPriceVenues(baseVenues: Venue[], drops: Map<string, MapDrop[]>): Venue[] {
  return useMemo(() => mergeVenueDrops(baseVenues, drops), [baseVenues, drops]);
}
