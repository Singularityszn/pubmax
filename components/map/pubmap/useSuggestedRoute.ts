"use client";

import { useMemo } from "react";
import type { MapCameraFocus } from "@/lib/mapCameraFocus";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { getNightArea, type NightAreaSlug } from "@/lib/nightAreas";
import { suggestedCrawl } from "@/lib/suggestedCrawl";
import type { Filters, Venue } from "@/lib/venues";

const EMPTY_ROUTE: Venue[] = [];

export function useSuggestedRoute(
  wanted: boolean,
  venues: Venue[],
  filters: Filters,
  prices: ReadonlyMap<string, MapLensPrice> | undefined,
  focus: MapCameraFocus | null,
  area: NightAreaSlug | null,
) {
  return useMemo(() => {
    if (!wanted) return EMPTY_ROUTE;
    if (focus && focus.source !== "opening-location") {
      return suggestedCrawl(venues, filters, prices, focus.center);
    }
    const centre = area ? getNightArea(area).centre : null;
    return suggestedCrawl(venues, filters, prices, centre ? [centre.lng, centre.lat] : null);
  }, [wanted, venues, filters, prices, focus, area]);
}
