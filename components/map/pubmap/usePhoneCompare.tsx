"use client";

import { useCallback, useMemo } from "react";
import dynamic from "next/dynamic";
import { ChevronDown } from "lucide-react";

import type { CompareDrink } from "@/components/map/VenueCompareDrink";
import type { EuroBudget } from "@/components/map/usePintBudgetChoices";
import type { MapCompare } from "@/components/mobile/MapCompareShelf";
import { Chip } from "@/components/ui/chip";
import { budgetLabel, drinkBudgetChoices } from "@/lib/drinkBudgetChoices";
import { filtersForPintBrand, filtersForSearchView } from "@/lib/drinkLanes";
import { filterMapVenues, mapFiltersSuspendUkBasePubs } from "@/lib/filterMapVenues";
import { drinkCompareRows } from "@/lib/mapDrinkCompare";
import { buildUkBasePubListModel, projectedItemIdsInViewport, type UkBasePubListModel } from "@/lib/mapVenueList";
import { namedBeerList, readMapSearchView, withoutSearchDrinkWords, withoutSearchLimit, withPintBudget } from "@/lib/mapSearchView";
import type { MapOverlay } from "@/lib/mobileShell";
import { NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { usesPintLimit } from "@/lib/pourBudgetFilter";
import { mapPinFilters } from "@/lib/pubMap";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { filterVenuesByKind, isPublicRankablePub } from "@/lib/venueKindFilters";
import type { LiveMapModel } from "./useLiveMap";
import { CIDER_LENS_ID } from "./useNamedBeerLens";

const DrinkBudgetSheet = dynamic(() => import("@/components/map/DrinkBudgetSheet"), { ssr: false });

/** The drink discovery controls: the price limit and the two pubs the map compares. */
export function usePhoneCompare(model: LiveMapModel, { base, euroBudget, pinsRevealed, onOverlay, onHome, onVenue, onBasePub, onPrefetch }: {
  base: UkBasePubListModel;
  euroBudget: EuroBudget | null;
  pinsRevealed: boolean;
  onOverlay: (overlay: MapOverlay) => void;
  onHome: () => void;
  onVenue: (id: string) => void;
  onBasePub: (pub: UkBasePub) => void;
  onPrefetch: (id: string) => void;
}) {
  const { cityId } = model;
  const { liveMap, mobileViewport } = model.session;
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
  const drink = euroBudget?.beer ?? namedBeer?.label ?? (pintsOnly ? "pint" : activeLensNoun?.toLowerCase() ?? "drink");
  const currency = euroBudget ? "EUR" : "GBP";
  const limit = euroBudget ? euroBudget.maxCents : activeBudgetPence;

  const setBudget = useCallback((pence: number | null) => {
    if (euroBudget) euroBudget.change(pence);
    else if (usesPintLimit(budgetLane)) setFilters((current) => withPintBudget(current, pence === null ? null : pence / 100));
    else setDrinkMaxPence(pence);
    onHome();
  }, [budgetLane, euroBudget, onHome, setDrinkMaxPence, setFilters]);

  // A filter the count cannot repeat leaves the limits without a count.
  const countable = pintsOnly && mapBounds !== null && !savedOnly && !nearbyMapResultForView && !priceBanded.narrowed
    && !pinFavoritePint && !filters.openNow && !filters.lastOrders;
  const countsBasePubs = !namedBeer && !mapFiltersSuspendUkBasePubs(effectiveMapFilters);
  const readPrices = useCallback(() => {
    if (euroBudget) return euroBudget.prices ? { prices: [...euroBudget.prices.values()], upToPence: null } : null;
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
      venues: inView(filterVenuesByKind(inArea, venueKindVisibility).filter(isPublicRankablePub), (venue) => [venue.longitude, venue.latitude]),
      baseRows: countsBasePubs
        ? buildUkBasePubListModel(inView(residentUkBasePubs.filter((pub) => pub.currency !== "EUR" && !baseKindFilter?.hides(pub)), (pub) => [pub.lng, pub.lat]), null).rows : [],
      origin: [0, 0], lensPrices: namedBeer?.prices ?? null, signals: venueSignals, zoneIndex, maxPence: null, pintLabel,
    }).map((row) => Math.round(row.price * 100));
    // The UK layer holds only the pubs inside the limit that is on, so no higher limit can be counted.
    return { prices, upToPence: countsBasePubs ? activeBudgetPence : null };
  }, [activeBudgetPence, baseKindFilter, countable, countsBasePubs, effectiveMapFilters, euroBudget, liveMap, mapBounds, namedBeer, pintLabel, pubsInViewDelivered, residentUkBasePubs, ukBaseStatus, venueKindVisibility, venueSignals, venues, zoneIndex]);

  const priced = experienceLens === "all" && !spoonsValueLane;
  const limited = priced && budgetLane !== null && (usesPintLimit(budgetLane) || cityId === "london");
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
      const keepQuestion = view.area && (sameBeer || (view.anyPint && !brandId));
      const next = brandId === CIDER_LENS_ID ? current : brandId ? filtersForPintBrand(current, brandId) : filtersForSearchView(current);
      const query = brandId ? next.query : withoutSearchDrinkWords(current.query);
      return {
        ...next,
        maxPrice: sameBeer || (view.area && (view.beer || view.anyPint)) ? current.maxPrice : NO_PINT_PRICE_CAP,
        query: keepQuestion ? current.query : query,
      };
    });
    onHome();
  }, [onHome, setDrinkMaxPence, setFilters]);

  function listBudget() {
    if (!limited) return null;
    if (!mobileViewport && euroBudget) return (
      <select aria-label="Maximum pint price" className="uiChip" value={limit ?? ""}
        onChange={({ target }) => euroBudget.change(target.value ? Number(target.value) : null)}>
        {[null, ...drinkBudgetChoices("beer", limit)].map((value) =>
          <option key={value ?? "any"} value={value ?? ""}>{budgetLabel(value, currency)}</option>)}
      </select>
    );
    return (
      <Chip aria-pressed={limit !== null} onClick={() => onOverlay("budget")}>
        {budgetLabel(limit, currency)}<ChevronDown size={16} aria-hidden="true" />
      </Chip>
    );
  }
  const euroRetry = euroBudget?.retry;
  const priceStatus = euroRetry ? "degraded" : namedBeer?.status ?? budgetReadStatus;
  const retryPrices = euroRetry ?? namedBeer?.retry ?? retryListedPrices;
  return {
    compareDrink,
    onRetryPrices: priceStatus === "degraded" ? retryPrices : undefined,
    shell: {
      compare,
      budgetPence: limit,
      budgetContent: limited && budgetLane ? (
        <DrinkBudgetSheet lane={budgetLane} drink={drink} maxPence={limit} currency={currency} readPrices={readPrices}
          status={priceStatus} onRetry={retryPrices} onChange={setBudget} />
      ) : undefined,
    },
    listBudget: listBudget(),
  };
}
