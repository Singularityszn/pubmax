"use client";

import { useCallback, useMemo } from "react";
import { pintBudgetPence, withPintBudget } from "@/lib/mapSearchView";
import { CATEGORY_META, type DrinkCategory } from "@/lib/drinks";
import { filterVenuesByDrinkMax, isDrinkBudgetCapActive, pourLaneFor, usesPintLimit } from "@/lib/pourBudgetFilter";
import { trustedDrinkLensPrices, type CategoryPriceIndexStatus } from "@/lib/mapExperienceLens";
import type { CommunityPrice } from "@/lib/communityPrice";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { useNonBeerListedPrices } from "@/components/map/useNonBeerListedPrices";
import { filterVenues as venuesMatching, initialFilters, type Filters, type Venue } from "@/lib/venues";
import type { ListedPourObservation } from "@/lib/listedPourObservation";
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
  label: string = CATEGORY_META[category].label,
) {
  if (namedServingBudget) prices = new Map();
  for (const [venueId, row] of listed) {
    if (prices.has(venueId)) continue;
    prices.set(venueId, {
      venueId,
      category,
      categoryLabel: label,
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
  const inLondon = cityId === "london";
  // Only London's menus are read by drink. Elsewhere the map has one price per category.
  const drinkLane = pourLaneFor(category, inLondon ? options.drinkSubtype : "");
  const hasBudgetLane = inLondon && drinkLane !== null;
  const namedServingBudget = hasBudgetLane && maxPence !== null;
  const { prices: listed, status: listedStatus, retry, subtypeOnly } = useNonBeerListedPrices(category, cityId, options.drinkSubtype);
  const drinkLensPrices = useMemo(() => {
    if (!category) return namedBeer?.prices ?? null;
    // Community reports identify a category only. They cannot answer a named subtype.
    const community = subtypeOnly ? new Map() : trustedDrinkLensPrices(rows, category);
    return mergeListedDrinkLensPrices(community, listed, category, namedServingBudget, drinkLane === "prosecco" ? "Prosecco" : undefined);
  }, [category, drinkLane, listed, rows, namedBeer, namedServingBudget, subtypeOnly]);
  const pricePence = useMemo(() => new Map([...(drinkLensPrices ?? [])].map(([id, price]) => [id, Math.round(price.priceGbp * 100)])), [drinkLensPrices]);
  const budgetLane: PourLaneId | null = activeLane !== "beer"
    ? pourLaneFor(activeLane, inLondon ? options.drinkSubtype : "")
    : namedBeer ? pourLaneFor("beer", options.drinkSubtype, namedBeer.id) : "beer";
  const pintLimit = usesPintLimit(budgetLane);
  const activeBudgetPence = pintLimit
    ? experienceLensActive ? null : pintBudgetPence(options.query ?? "", maxPrice, namedBeer ? "selected" : "base")
    : hasBudgetLane ? maxPence : null;
  const filterMaxPence = hasBudgetLane ? maxPence : namedBeer ? activeBudgetPence : null;
  const filterVenues = useCallback(<T extends Pick<Venue, "id" | "name" | "kind">>(venues: T[]) => {
    // A listed price proves the pub pours the beer, whatever its short map row names.
    const named = namedBeer && new Set(venuesMatching(venues as unknown as Venue[], { ...initialFilters, drinkBrand: namedBeer.id }).map((venue) => venue.id));
    const pouring = namedBeer && named ? venues.filter((venue) => namedBeer.prices.has(venue.id) || named.has(venue.id)) : venues;
    // The home page counts pubs, so a limit keeps pubs. Without one, bars keep their pins.
    const counted = inLondon && filterMaxPence !== null ? pouring.filter(isPublicRankablePub) : pouring;
    const withinLimit = filterVenuesByDrinkMax(counted, pricePence, filterMaxPence);
    // The list holds only priced pubs under a limit, so the pins do too. A failed read keeps every pub.
    const pricesRead = namedBeer ? inLondon && filterMaxPence !== null && namedBeer.status === "ready" : namedServingBudget && listedStatus === "ready";
    return pricesRead ? withinLimit.filter((venue) => pricePence.has(venue.id)) : withinLimit;
  }, [filterMaxPence, inLondon, listedStatus, namedBeer, namedServingBudget, pricePence]);
  const capActive = isDrinkBudgetCapActive(activeBudgetPence);
  const onClear = useCallback(() => {
    if (pintLimit) {
      setFilters((current) => withPintBudget(current, null));
    } else setDrinkMaxPence(null);
  }, [pintLimit, setDrinkMaxPence, setFilters]);
  const budgetReadStatus = namedServingBudget ? listedStatus : "ready";
  return { retry, namedServingBudget, budgetReadStatus, listedStatus, drinkLensPrices, filterVenues, capActive, budgetLane, activeBudgetPence, onClear, pricePence };
}
