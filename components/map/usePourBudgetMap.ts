"use client";

import { useCallback, useMemo } from "react";
import { CATEGORY_META, type DrinkCategory } from "@/lib/drinks";
import { filterVenuesByDrinkMax, isDrinkBudgetCapActive } from "@/lib/pourBudgetFilter";
import { trustedDrinkLensPrices } from "@/lib/mapExperienceLens";
import type { CommunityPrice } from "@/lib/communityPrice";
import { useNonBeerListedPrices } from "@/components/map/useNonBeerListedPrices";
import { hasPintPriceCap, NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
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
  experienceLensActive: boolean;
  setDrinkMaxPence: (value: number | null) => void;
  setFilters: (updater: (current: Filters) => Filters) => void;
}) {
  const { activeLane, maxPrice, experienceLensActive, setDrinkMaxPence, setFilters } = options;
  const hasBudgetLane = category === "wine" || category === "cocktail" || category === "alcohol-free" || category === "coffee";
  const listed = useNonBeerListedPrices(category);
  const drinkLensPrices = useMemo(() => {
    if (!category) return null;
    return mergeListedDrinkLensPrices(trustedDrinkLensPrices(rows, category), listed, category, rows);
  }, [category, listed, rows]);
  const pricePence = useMemo(() => new Map([...(drinkLensPrices ?? [])].map(([id, price]) => [id, Math.round(price.priceGbp * 100)])), [drinkLensPrices]);
  const filterVenues = useCallback(<T extends { id: string }>(venues: T[]) =>
    filterVenuesByDrinkMax(venues, pricePence, hasBudgetLane ? maxPence : null), [hasBudgetLane, maxPence, pricePence]);
  const budgetLane: PourLaneId | null = activeLane === "beer" ? "beer"
    : activeLane === "alcohol-free" ? "af"
      : activeLane === "wine" || activeLane === "cocktail" || activeLane === "coffee" ? activeLane : null;
  const effectiveBeerMaxPrice = experienceLensActive ? NO_PINT_PRICE_CAP : maxPrice;
  const activeBudgetPence = budgetLane === "beer"
    ? hasPintPriceCap(effectiveBeerMaxPrice) ? Math.round(effectiveBeerMaxPrice * 100) : null
    : budgetLane ? maxPence : null;
  const capActive = isDrinkBudgetCapActive(activeBudgetPence);
  const effectivePinCap = !hasBudgetLane || maxPence === null ? null : maxPence / 100;
  const onClear = useCallback(() => {
    if (budgetLane === "beer") {
      setFilters((current) => ({ ...current, maxPrice: NO_PINT_PRICE_CAP }));
    } else setDrinkMaxPence(null);
  }, [budgetLane, setDrinkMaxPence, setFilters]);
  return { drinkLensPrices, filterVenues, effectivePinCap, capActive, budgetLane, activeBudgetPence, onClear, pricePence };
}
