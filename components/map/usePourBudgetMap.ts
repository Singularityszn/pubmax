"use client";

import { useCallback, useMemo } from "react";
import { CATEGORY_META, type DrinkCategory } from "@/lib/drinks";
import { filterVenuesByDrinkMax, isDrinkBudgetCapActive } from "@/lib/pourBudgetFilter";
import { trustedDrinkLensPrices } from "@/lib/mapExperienceLens";
import type { CommunityPrice } from "@/lib/communityPrice";
import { useNonBeerListedPrices } from "@/components/map/useNonBeerListedPrices";
import { hasPintPriceCap } from "@/lib/pintPriceCapValue";
import type { Filters } from "@/lib/venues";
import type { PourLaneId } from "@/lib/landingPourData";

export function mergeListedDrinkLensPrices(
  prices: ReturnType<typeof trustedDrinkLensPrices>,
  listed: ReadonlyMap<string, number>,
  category: DrinkCategory,
  communityRows: ReadonlyMap<string, readonly CommunityPrice[]>,
) {
  for (const [venueId, pence] of listed) {
    if (prices.has(venueId) || communityRows.get(venueId)?.some((row) => row.drinkCategory === category)) continue;
    prices.set(venueId, {
      venueId,
      category,
      categoryLabel: CATEGORY_META[category].label,
      priceGbp: pence / 100,
      source: "listed-menu",
    });
  }
  return prices;
}

export function usePourBudgetMap(category: DrinkCategory | null, rows: ReadonlyMap<string, readonly CommunityPrice[]>, maxPence: number | null, options: {
  activeLane: DrinkCategory;
  maxPrice: Filters["maxPrice"];
  clearPintMaxPrice: number;
  setDrinkMaxPence: (value: number | null) => void;
  setFilters: (updater: (current: Filters) => Filters) => void;
}) {
  const hasBudgetLane = category === "wine" || category === "cocktail" || category === "alcohol-free" || category === "coffee";
  const listed = useNonBeerListedPrices(category);
  const drinkLensPrices = useMemo(() => {
    if (!category) return null;
    return mergeListedDrinkLensPrices(trustedDrinkLensPrices(rows, category), listed, category, rows);
  }, [category, listed, rows]);
  const pricePence = useMemo(() => new Map([...(drinkLensPrices ?? [])].map(([id, price]) => [id, Math.round(price.priceGbp * 100)])), [drinkLensPrices]);
  const filterVenues = useCallback(<T extends { id: string }>(venues: T[]) =>
    filterVenuesByDrinkMax(venues, pricePence, hasBudgetLane ? maxPence : null), [hasBudgetLane, maxPence, pricePence]);
  const budgetLane: PourLaneId | null = options.activeLane === "beer" ? "beer"
    : options.activeLane === "alcohol-free" ? "af"
      : options.activeLane === "wine" || options.activeLane === "cocktail" || options.activeLane === "coffee" ? options.activeLane : null;
  const activeBudgetPence = budgetLane === "beer"
    ? hasPintPriceCap(options.maxPrice) ? Math.round(options.maxPrice * 100) : null
    : budgetLane ? maxPence : null;
  const capActive = isDrinkBudgetCapActive(activeBudgetPence);
  const effectivePinCap = !hasBudgetLane || maxPence === null ? null : maxPence / 100;
  const onClear = useCallback(() => {
    if (budgetLane === "beer") {
      options.setFilters((current) => ({ ...current, maxPrice: options.clearPintMaxPrice }));
    } else options.setDrinkMaxPence(null);
  }, [budgetLane, options]);
  return { drinkLensPrices, filterVenues, effectivePinCap, capActive, budgetLane, activeBudgetPence, onClear, pricePence };
}
