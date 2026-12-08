"use client";

import { useCallback, useMemo } from "react";
import { CATEGORY_META, type DrinkCategory } from "@/lib/drinks";
import { filterVenuesByDrinkMax } from "@/lib/pourBudgetFilter";
import { trustedDrinkLensPrices, type MapLensPrice } from "@/lib/mapExperienceLens";
import type { CommunityPrice } from "@/lib/communityPrice";
import { useNonBeerListedPrices } from "@/components/map/useNonBeerListedPrices";

export function usePourBudgetMap(category: DrinkCategory | null, rows: ReadonlyMap<string, readonly CommunityPrice[]>, maxPence: number | null) {
  const hasBudgetLane = category === "wine" || category === "cocktail" || category === "alcohol-free" || category === "coffee";
  const listed = useNonBeerListedPrices(category);
  const drinkLensPrices = useMemo(() => {
    if (!category) return null;
    const prices = trustedDrinkLensPrices(rows, category);
    for (const [venueId, pence] of listed) {
      const current = prices.get(venueId);
      if (!current || pence < current.priceGbp * 100) {
        const listedPrice: MapLensPrice = {
          venueId,
          category,
          categoryLabel: CATEGORY_META[category].label,
          priceGbp: pence / 100,
          source: "listed-menu",
        };
        prices.set(venueId, listedPrice);
      }
    }
    return prices;
  }, [category, listed, rows]);
  const pricePence = useMemo(() => new Map([...(drinkLensPrices ?? [])].map(([id, price]) => [id, Math.round(price.priceGbp * 100)])), [drinkLensPrices]);
  const filterVenues = useCallback(<T extends { id: string }>(venues: readonly T[]) =>
    filterVenuesByDrinkMax(venues, pricePence, hasBudgetLane ? maxPence : null), [hasBudgetLane, maxPence, pricePence]);
  const effectivePinCap = !hasBudgetLane || maxPence === null ? null : maxPence / 100;
  return { drinkLensPrices, filterVenues, effectivePinCap };
}
