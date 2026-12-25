"use client";

import { useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { ChevronDown } from "lucide-react";

import type { CompareDrink } from "@/components/map/VenueCompareDrink";
import type { MapCompare } from "@/components/mobile/MapCompareShelf";
import { Chip } from "@/components/ui/chip";
import { budgetLabel } from "@/lib/drinkBudgetChoices";
import { filtersForPintBrand, filtersForSearchView } from "@/lib/drinkLanes";
import { filterMapVenues, mapFiltersSuspendUkBasePubs } from "@/lib/filterMapVenues";
import { drinkCompareRows } from "@/lib/mapDrinkCompare";
import { buildUkBasePubListModel, projectedItemIdsInViewport, type UkBasePubListModel } from "@/lib/mapVenueList";
import { namedBeerList, readMapSearchView, withoutSearchDrinkWords, withoutSearchLimit } from "@/lib/mapSearchView";
import type { MapOverlay } from "@/lib/mobileShell";
import { NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { mapPinFilters } from "@/lib/pubMap";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { filterVenuesByKind } from "@/lib/venueKindFilters";
import type { LiveMapModel } from "./useLiveMap";

const DrinkBudgetSheet = dynamic(() => import("@/components/map/DrinkBudgetSheet"), { ssr: false });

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
  const { liveMap } = model.session;
  const { pubsInViewDelivered } = model.viewport;
  const {
    experienceLens, namedBeer, filters, mapBounds, savedOnly, venueKindVisibility, budgetLane, activeBudgetPence,
    mapDrinkLensCategory, budgetReadStatus, retryListedPrices, setFilters, setDrinkMaxPence,
    mapListSortMode, setMapListSortMode, spoonsValueLane, pinFavoritePint, userLocation,
  } = model.filters;
  const {
    venues, venueSignals, zoneIndex, effectiveMapFilters, nearbyMapResultForView, priceBanded, residentUkBasePubs, ukBaseStatus, baseKindFilter,
    mapVenueListInput, activeLensNoun,
  } = model.pins;

  const pintsOnly = mapDrinkLensCategory === null;
  const refined = Boolean(filters.drinkSubtype || filters.drinkBrand);
  const pintLabel = namedBeer ? `${namedBeer.label} pint` : refined ? "Cheapest pint" : "Pint";
  const drink = namedBeer?.label ?? (pintsOnly ? "pint" : activeLensNoun?.toLowerCase() ?? "drink");

  const setBudget = useCallback((pence: number | null) => {
    if (budgetLane === "beer") setFilters((current) => ({
      ...current, maxPrice: pence === null ? NO_PINT_PRICE_CAP : pence / 100,
      query: namedBeer ? withoutSearchLimit(current.query) : current.query,
    }));
    else setDrinkMaxPence(pence);
    onHome();
  }, [budgetLane, namedBeer, onHome, setDrinkMaxPence, setFilters]);

  // A filter the count cannot repeat leaves the limits without a count.
  const countable = pintsOnly && mapBounds !== null && !savedOnly && !nearbyMapResultForView && !priceBanded.narrowed
    && !pinFavoritePint && !filters.openNow && !filters.lastOrders;
  const countsBasePubs = !namedBeer && !mapFiltersSuspendUkBasePubs(effectiveMapFilters);
  const readPrices = useCallback(() => {
    // The UK layer still reading, or too far out to read, would leave its priced pubs out of the count.
    if (countsBasePubs && ukBaseStatus !== "ready") return null;
    if (!countable || !liveMap || !mapBounds || !pubsInViewDelivered(mapBounds)) return null;
    // The list's own membership. The bounds of a tilted map also hold pubs that are off the screen.
    const { clientWidth: width, clientHeight: height } = liveMap.getContainer();
    const inView = <T extends { id: string }>(items: readonly T[], lngLat: (item: T) => [number, number]) => {
      const ids = new Set(projectedItemIdsInViewport(items, (item) => liveMap.project(lngLat(item)), { width, height }));
      return items.filter((item) => ids.has(item.id));
    };
    const uncapped = filterMapVenues(venues, { ...mapPinFilters(effectiveMapFilters), maxPrice: NO_PINT_PRICE_CAP },
      (id) => Boolean(venueSignals.get(id)?.hasPintDrops), undefined, venueSignals);
    const inArea = namedBeer ? namedBeerList(uncapped, withoutSearchLimit(effectiveMapFilters.query), namedBeer.prices) : uncapped;
    const prices = drinkCompareRows({
      venues: inView(filterVenuesByKind(inArea, venueKindVisibility), (venue) => [venue.longitude, venue.latitude]),
      baseRows: countsBasePubs
        ? buildUkBasePubListModel(inView(residentUkBasePubs.filter((pub) => !baseKindFilter?.hides(pub)), (pub) => [pub.lng, pub.lat]), null).rows : [],
      origin: [0, 0], lensPrices: namedBeer?.prices ?? null, signals: venueSignals, zoneIndex, maxPence: null, pintLabel,
    }).map((row) => Math.round(row.priceGbp * 100));
    // The UK layer holds only the pubs inside the limit that is on, so no higher limit can be counted.
    return { prices, upToPence: countsBasePubs ? activeBudgetPence : null };
  }, [activeBudgetPence, baseKindFilter, countable, countsBasePubs, effectiveMapFilters, liveMap, mapBounds, namedBeer, pintLabel, pubsInViewDelivered, residentUkBasePubs, ukBaseStatus, venueKindVisibility, venueSignals, venues, zoneIndex]);

  const priced = experienceLens === "all" && !spoonsValueLane;
  const limited = priced && budgetLane !== null && (budgetLane === "beer" || cityId === "london");
  // A typed drink or "under £5" asks for prices this comparison does not read. The search answers it.
  const searchAsks = useMemo(() => {
    const view = readMapSearchView(filters.query);
    return !namedBeer && (view.priceLimit !== null || (pintsOnly && view.drink !== null && !view.anyPint));
  }, [filters.query, namedBeer, pintsOnly]);
  const located = userLocation !== null;
  const compare = useMemo<MapCompare | null>(() => pinsRevealed && priced && !searchAsks && !pinFavoritePint ? {
    input: mapVenueListInput, base, pintLabel, maxPence: activeBudgetPence, located, sort: mapListSortMode,
    onSort: setMapListSortMode, onVenue, onBasePub, onPrefetch,
  } : null, [activeBudgetPence, base, located, mapListSortMode, mapVenueListInput, onBasePub, onPrefetch, onVenue, pinFavoritePint, pinsRevealed, pintLabel, priced, searchAsks, setMapListSortMode]);

  const compareDrink = useCallback(({ brandId }: CompareDrink) => {
    setDrinkMaxPence(null);
    setFilters((current) => {
      const view = readMapSearchView(current.query);
      const sameBeer = brandId && view.beer?.id === brandId;
      const next = brandId ? filtersForPintBrand(current, brandId, { clearRefinements: true }) : filtersForSearchView(current);
      // A place word on its own matches pub names. Keep the area question for its radius.
      return {
        ...next,
        maxPrice: sameBeer ? current.maxPrice : NO_PINT_PRICE_CAP,
        query: sameBeer && view.area ? current.query : withoutSearchDrinkWords(current.query),
      };
    });
    onHome();
  }, [onHome, setDrinkMaxPence, setFilters]);

  const priceStatus = namedBeer?.status ?? budgetReadStatus;
  const retryPrices = namedBeer?.retry ?? retryListedPrices;
  return {
    compareDrink,
    onRetryPrices: priceStatus === "degraded" ? retryPrices : undefined,
    shell: {
      compare,
      budgetPence: activeBudgetPence,
      budgetContent: limited && budgetLane ? (
        <DrinkBudgetSheet lane={budgetLane} drink={drink} maxPence={activeBudgetPence} readPrices={readPrices}
          status={priceStatus} onRetry={retryPrices} onChange={setBudget} />
      ) : undefined,
    },
    listBudget: limited ? (
      <Chip aria-pressed={activeBudgetPence !== null} onClick={() => onOverlay("budget")}>
        {budgetLabel(activeBudgetPence)}<ChevronDown size={16} aria-hidden="true" />
      </Chip>
    ) : null,
  };
}
