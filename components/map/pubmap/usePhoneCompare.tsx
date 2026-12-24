"use client";

import { useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { ChevronDown } from "lucide-react";

import type { CompareDrink } from "@/components/map/VenueCompareDrink";
import type { MapCompare } from "@/components/mobile/MapCompareShelf";
import { Chip } from "@/components/ui/chip";
import { budgetLabel } from "@/lib/drinkBudgetChoices";
import { filterMapVenues } from "@/lib/filterMapVenues";
import { drinkCompareRows } from "@/lib/mapDrinkCompare";
import { buildUkBasePubListModel, type UkBasePubListModel } from "@/lib/mapVenueList";
import { readMapSearchView, withoutSearchDrinkWords } from "@/lib/mapSearchView";
import type { MapOverlay } from "@/lib/mobileShell";
import { NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { mapPinFilters } from "@/lib/pubMap";
import type { MapBounds } from "@/lib/slimShards";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { filterVenuesByKind } from "@/lib/venueKindFilters";
import type { LiveMapModel } from "./useLiveMap";

const DrinkBudgetSheet = dynamic(() => import("@/components/map/DrinkBudgetSheet"), { ssr: false });

const inBounds = (bounds: MapBounds, lng: number, lat: number) =>
  lng >= bounds.west && lng <= bounds.east && lat >= bounds.south && lat <= bounds.north;

/** The drink discovery controls: the price limit and the two pubs the map compares. */
export function usePhoneCompare(model: LiveMapModel, { base, pinsRevealed, onOverlay, onHome, onVenue, onBasePub, onPrefetch }: {
  base: UkBasePubListModel;
  pinsRevealed: boolean;
  onOverlay: (overlay: MapOverlay) => void;
  onHome: () => void;
  onVenue: (id: string) => void;
  onBasePub: (pub: UkBasePub) => void;
  onPrefetch: (id: string) => void;
}) {
  const { cityId } = model;
  const { pubsInViewDelivered } = model.viewport;
  const {
    experienceLens, namedBeer, filters, mapBounds, savedOnly, venueKindVisibility, budgetLane, activeBudgetPence,
    mapDrinkLensCategory, budgetReadStatus, retryListedPrices, setFilters, setDrinkMaxPence,
    mapListSortMode, setMapListSortMode, spoonsValueLane, pinFavoritePint, userLocation,
  } = model.filters;
  const {
    venues, venueSignals, zoneIndex, effectiveMapFilters, nearbyMapResultForView, priceBanded, residentUkBasePubs,
    mapVenueListInput, activeLensNoun,
  } = model.pins;

  const pintsOnly = mapDrinkLensCategory === null;
  const refined = Boolean(filters.drinkSubtype || filters.drinkBrand);
  const pintLabel = namedBeer ? `${namedBeer.label} pint` : refined ? "Cheapest pint" : "Pint";
  const drink = namedBeer?.label ?? (pintsOnly ? "pint" : activeLensNoun?.toLowerCase() ?? "drink");

  const setBudget = useCallback((pence: number | null) => {
    if (budgetLane === "beer") setFilters((current) => ({ ...current, maxPrice: pence === null ? NO_PINT_PRICE_CAP : pence / 100 }));
    else setDrinkMaxPence(pence);
    onHome();
  }, [budgetLane, onHome, setDrinkMaxPence, setFilters]);

  // A filter the count cannot repeat leaves the limits without a count.
  const countable = pintsOnly && mapBounds !== null && !savedOnly && !nearbyMapResultForView && !priceBanded.narrowed
    && !filters.openNow && !filters.lastOrders;
  const readPrices = useCallback(() => {
    if (!countable || !mapBounds || !pubsInViewDelivered(mapBounds)) return null;
    const uncapped = filterMapVenues(venues, { ...mapPinFilters(effectiveMapFilters), maxPrice: NO_PINT_PRICE_CAP },
      (id) => Boolean(venueSignals.get(id)?.hasPintDrops), undefined, venueSignals);
    return drinkCompareRows({
      venues: filterVenuesByKind(uncapped, venueKindVisibility).filter((venue) => inBounds(mapBounds, venue.longitude, venue.latitude)),
      baseRows: activeBudgetPence === null && !refined
        ? buildUkBasePubListModel(residentUkBasePubs.filter((pub) => inBounds(mapBounds, pub.lng, pub.lat)), null).rows : [],
      origin: [0, 0], lensPrices: namedBeer?.prices ?? null, signals: venueSignals, zoneIndex, maxPence: null, pintLabel,
    }).map((row) => Math.round(row.priceGbp * 100));
  }, [activeBudgetPence, countable, effectiveMapFilters, mapBounds, namedBeer, pintLabel, pubsInViewDelivered, refined, residentUkBasePubs, venueKindVisibility, venueSignals, venues, zoneIndex]);

  const priced = experienceLens === "all" && !spoonsValueLane;
  const limited = priced && budgetLane !== null && (budgetLane === "beer" || cityId === "london");
  // A typed drink or "under £5" asks for prices this comparison does not read. The search answers it.
  const searchAsks = useMemo(() => {
    const view = readMapSearchView(filters.query);
    return view.underGbp !== null || (pintsOnly && !namedBeer && view.drink !== null && !view.anyPint);
  }, [filters.query, namedBeer, pintsOnly]);
  const located = userLocation !== null;
  const compare = useMemo<MapCompare | null>(() => pinsRevealed && priced && !searchAsks && !pinFavoritePint ? {
    input: mapVenueListInput, base, pintLabel, maxPence: activeBudgetPence, located, sort: mapListSortMode,
    onSort: setMapListSortMode, onVenue, onBasePub, onPrefetch,
  } : null, [activeBudgetPence, base, located, mapListSortMode, mapVenueListInput, onBasePub, onPrefetch, onVenue, pinFavoritePint, pinsRevealed, pintLabel, priced, searchAsks, setMapListSortMode]);

  const compareDrink = useCallback(({ brandId }: CompareDrink) => {
    setDrinkMaxPence(null);
    setFilters((current) => ({
      ...current, maxPrice: NO_PINT_PRICE_CAP, query: withoutSearchDrinkWords(current.query),
      ...(brandId ? { drinkCategory: "beer", drinkBrand: brandId, drinkSubtype: "" } : {}),
    }));
    onHome();
  }, [onHome, setDrinkMaxPence, setFilters]);

  return {
    compareDrink,
    shell: {
      compare,
      budgetPence: activeBudgetPence,
      budgetContent: limited && budgetLane ? (
        <DrinkBudgetSheet lane={budgetLane} drink={drink} maxPence={activeBudgetPence} readPrices={readPrices}
          status={namedBeer?.status ?? budgetReadStatus} onRetry={namedBeer?.retry ?? retryListedPrices} onChange={setBudget} />
      ) : undefined,
    },
    listBudget: limited ? (
      <Chip aria-pressed={activeBudgetPence !== null} onClick={() => onOverlay("budget")}>
        {budgetLabel(activeBudgetPence)}<ChevronDown size={16} aria-hidden="true" />
      </Chip>
    ) : null,
  };
}
