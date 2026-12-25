"use client";

import { useCallback, useMemo } from "react";
import { readMapSearchView, searchBudgetPence, withoutSearchLimit } from "@/lib/mapSearchView";
import { CATEGORY_META, type DrinkCategory } from "@/lib/drinks";
import { filterVenuesByDrinkMax, isDrinkBudgetCapActive } from "@/lib/pourBudgetFilter";
import { trustedDrinkLensPrices, type CategoryPriceIndexStatus } from "@/lib/mapExperienceLens";
import type { CommunityPrice } from "@/lib/communityPrice";
import { useNonBeerListedPrices } from "@/components/map/useNonBeerListedPrices";
import { hasPintPriceCap, NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { filterVenues as venuesMatching, initialFilters, type Filters, type Venue } from "@/lib/venues";
import { nonBeerPourLane, type ListedPourObservation } from "@/lib/landingNonBeerEligibility";
import type { PourLaneId } from "@/lib/landingPourData";
import type { NamedBeerLens } from "@/components/map/pubmap/useNamedBeerLens";

export function combinedDrinkIndexStatus(community: CategoryPriceIndexStatus, listed: CategoryPriceIndexStatus, namedServingBudget: boolean): CategoryPriceIndexStatus {
  if (namedServingBudget) return listed;
  if (listed === "idle") return community;
  if (community === "degraded" || listed === "degraded") return "degraded";
  if (community === "idle" || community === "loading" || listed === "loading") return "loading";
  return community === "partial" || listed === "partial" ? "partial" : "ready";
}

export function mergeListedDrinkLensPrices(
  prices: ReturnType<typeof trustedDrinkLensPrices>,
  listed: ReadonlyMap<string, ListedPourObservation>,
  category: DrinkCategory,
  namedServingBudget = false,
) {
  if (namedServingBudget) prices = new Map();
  for (const [venueId, row] of listed) {
    if (prices.has(venueId)) continue;
    prices.set(venueId, {
      venueId,
      category,
      categoryLabel: CATEGORY_META[category].label,
      priceGbp: row.pricePence / 100,
      drinkLabel: row.drink, servingSize: row.servingSize,
      sourceUrl: row.sourceUrl,
      observedAt: row.observedAt,
      source: "listed-menu",
    });
  }
  return prices;
}

export function usePourBudgetMap(category: DrinkCategory | null, rows: ReadonlyMap<string, readonly CommunityPrice[]>, maxPence: number | null, options: {
  cityId: string;
  activeLane: DrinkCategory;
  drinkSubtype?: string;
  maxPrice: Filters["maxPrice"];
  /** The one beer the filter names, whose own prices own the map. */
  namedBeer?: NamedBeerLens | null;
  query?: string;
  experienceLensActive: boolean;
  setDrinkMaxPence: (value: number | null) => void;
  setFilters: (updater: (current: Filters) => Filters) => void;
}) {
  const { cityId, activeLane, maxPrice, namedBeer = null, experienceLensActive, setDrinkMaxPence, setFilters } = options;
  const hasBudgetLane = cityId === "london" && nonBeerPourLane(category) !== null;
  const namedServingBudget = cityId === "london" && hasBudgetLane && maxPence !== null;
  const { prices: listed, status: listedStatus, retry, subtypeOnly } = useNonBeerListedPrices(category, cityId, options.drinkSubtype);
  const drinkLensPrices = useMemo(() => {
    if (!category) return namedBeer?.prices ?? null;
    // Community reports identify a category only. They cannot answer a named subtype.
    const community = subtypeOnly ? new Map() : trustedDrinkLensPrices(rows, category);
    return mergeListedDrinkLensPrices(community, listed, category, namedServingBudget);
  }, [category, listed, rows, namedBeer, namedServingBudget, subtypeOnly]);
  const pricePence = useMemo(() => new Map([...(drinkLensPrices ?? [])].map(([id, price]) => [id, Math.round(price.priceGbp * 100)])), [drinkLensPrices]);
  const budgetLane: PourLaneId | null = activeLane === "beer" ? "beer"
    : activeLane === "alcohol-free" ? "af"
      : activeLane === "wine" || activeLane === "cocktail" || activeLane === "coffee" ? activeLane : null;
  const effectiveBeerMaxPrice = experienceLensActive ? NO_PINT_PRICE_CAP : maxPrice;
  const chosen = hasPintPriceCap(effectiveBeerMaxPrice) ? Math.round(effectiveBeerMaxPrice * 100) : null;
  const activeBudgetPence = budgetLane === "beer"
    ? searchBudgetPence(namedBeer ? readMapSearchView(options.query ?? "").priceLimit : null, chosen)
    : hasBudgetLane ? maxPence : null;
  const filterMaxPence = hasBudgetLane ? maxPence : namedBeer ? activeBudgetPence : null;
  const filterVenues = useCallback(<T extends { id: string }>(venues: T[]) => {
    // A listed price proves the pub pours the beer, whatever its short map row names.
    const named = namedBeer && new Set(venuesMatching(venues as unknown as Venue[], { ...initialFilters, drinkBrand: namedBeer.id }).map((venue) => venue.id));
    const pouring = namedBeer && named ? venues.filter((venue) => namedBeer.prices.has(venue.id) || named.has(venue.id)) : venues;
    return filterVenuesByDrinkMax(pouring, pricePence, filterMaxPence);
  }, [filterMaxPence, namedBeer, pricePence]);
  const capActive = isDrinkBudgetCapActive(activeBudgetPence);
  const onClear = useCallback(() => {
    if (budgetLane === "beer") {
      setFilters((current) => ({ ...current, maxPrice: NO_PINT_PRICE_CAP, query: namedBeer ? withoutSearchLimit(current.query) : current.query }));
    } else setDrinkMaxPence(null);
  }, [budgetLane, namedBeer, setDrinkMaxPence, setFilters]);
  const budgetReadStatus = namedServingBudget ? listedStatus : "ready";
  return { retry, namedServingBudget, budgetReadStatus, listedStatus, drinkLensPrices, filterVenues, capActive, budgetLane, activeBudgetPence, onClear, pricePence };
}
