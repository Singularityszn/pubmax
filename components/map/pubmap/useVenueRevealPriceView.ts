import { useMemo } from "react";

import type { CommunityPrice } from "@/lib/communityPrice";
import { venueDrinkPriceView } from "@/lib/drinkLanes";
import type { DrinkCategory } from "@/lib/drinks";
import type { MapExperienceLens } from "@/lib/mapExperienceLens";
import type { VenueRevealRequest } from "@/lib/venueReveal";

export function useVenueRevealPriceView(
  request: VenueRevealRequest | null,
  selectedId: string | undefined,
  prices: ReadonlyMap<string, readonly CommunityPrice[]>,
  experienceLens: MapExperienceLens,
  drinkLensCategory: DrinkCategory | null,
): VenueRevealRequest | null {
  const rows = request && request.venueId === selectedId
    ? prices.get(selectedId)
    : undefined;
  return useMemo(() => {
    if (!request || request.venueId !== selectedId) return request;
    return { ...request, ...venueDrinkPriceView(rows, experienceLens, drinkLensCategory) };
  }, [request, selectedId, rows, experienceLens, drinkLensCategory]);
}
