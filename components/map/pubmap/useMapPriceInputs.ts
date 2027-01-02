"use client";

import { useDrinkBudgetFilters } from "@/components/map/pubmap/useDrinkBudgetFilters";
import { useSearchViewFilters } from "@/components/map/pubmap/useSearchViewFilters";
import { useCallback, useEffect, useMemo, useState } from "react";
import { type Venue } from "@/lib/venues";
import { loadWetherspoonsDirectory, type WetherspoonsPub } from "@/lib/wetherspoonsDirectory";
import { type MapVenueListSortMode } from "@/lib/mapVenueList";
import { withinReachOfCentre } from "@/lib/mapPriceAreas";
import { floatingMapListOpen } from "@/lib/mapSplitListFocus";
import { type BasemapProvider } from "@/components/map/canvas/tokens";
import { usePintDrops } from "@/components/map/usePintDrops";
import { useCommunityPrices } from "@/components/map/useCommunityPrices";
import { EMPTY_MAP_RENDERED_STATE, sameMapRenderedState, type MapRenderedState } from "@/lib/mapRenderedState";
import { useLiveDrops } from "@/components/map/useLiveDrops";
import { getFavoritePint } from "@/lib/favoritePint";
import { getSaved } from "@/lib/savedPubs";
import { type MapBounds, type SlimShardLoader } from "@/lib/slimShards";
import { useCityMapFocus } from "@/components/map/pubmap/useCityMapFocus";
import { type CityId } from "@/lib/cities";
import { isUkBaseId } from "@/lib/ukBasePubs";
import { useCoffeePilotCafes } from "@/components/map/useCoffeePilotCafes";
import { coffeePilotCafesInView, coffeePilotLensStatus } from "@/lib/coffeePilot";
import { mergeLazyDetailPins } from "@/lib/lazyVenueDetail";
import { warmVenueDetail } from "@/lib/warmVenueDetail";
import { useMapArrivalCard } from "@/components/map/useMapArrivalCard";
import { combinedDrinkIndexStatus, usePourBudgetMap } from "@/components/map/usePourBudgetMap";
import { isMapLensDrinkCategory, trustedNoAlcoholLensPrices, type CategoryPriceIndexStatus, type MapExperienceLens as MapExperienceLensValue } from "@/lib/mapExperienceLens";
import { loadSpoonsValueLane } from "@/lib/spoonsValueLane";
import { spoonsValueLensRequested, spoonsValueLensView, spoonsValueReadForToggle, type SpoonsValueLensState, type SpoonsValuePinLane } from "@/lib/spoonsValue";
import { type DrinkCategory } from "@/lib/drinks";
import { activeDrinkLane, DEFAULT_DRINK_LANE, filtersForUsualPint } from "@/lib/drinkLanes";
import { defaultPoiHiddenForViewport } from "@/lib/poiToggleGroups";
import { defaultVenueKindVisibility } from "@/lib/venueKindFilters";
import { withCityCameraAttitude, type MapViewportSnapshot, type NearbyMapResult } from "@/lib/mobileShell";
import { mapListOpenFromSearch } from "@/lib/mapListRoute";
import { pourLaneFor } from "@/lib/pourBudgetFilter";
import { drinkIndexStatusFor, mapDrinkLensSelection, mapPlaceContext } from "@/lib/pubMap";
import { readMapSearchView } from "@/lib/mapSearchView";
import { usesDrinkPriceList } from "@/lib/mapDrinkList";
import { useCiderLens, useNamedBeerLens } from "@/components/map/pubmap/useNamedBeerLens";
import { useLastOrdersVenueIds } from "@/components/map/pubmap/useLastOrdersVenueIds";
import { lastOrdersMapRequested } from "@/lib/lastOrdersList";
import { readSavedVenueIds, currentSearch, useMapLogRequest, type UserLocation } from "@/components/map/pubmap/mapSessionSupport";
import type { useMapSession } from "./useMapSession";

export function useMapPriceInputs(
  cityId: CityId,
  session: ReturnType<typeof useMapSession>,
) {
  const {
    city, arrivalSearch, mobileViewport, railViewport, isLondon, searchParams, seed, restoredMobileSession,
    invalidatePrivateCamera, restoredSession, pinsRevealed, mapSoftRetryActive, slimPins, openingViewport,
    locationFirstMapView, detailById, setDetailById,
  } = session;
  const [favoritePint, setFavoritePintState] = useState(getFavoritePint);
  const { storedFilters, setFilters, drinkMaxPence, setDrinkMaxPence } = useDrinkBudgetFilters(() => {
    const initial = restoredSession.filters;
    if (lastOrdersMapRequested(currentSearch())) return { ...initial, lastOrders: true };
    return isLondon && !arrivalSearch ? filtersForUsualPint(initial, favoritePint) : initial;
  }, seed.drinkMaxPence, cityId);
  const [experienceLens, setExperienceLens] =
    useState<MapExperienceLensValue>("all");
  const [mapViewport, setMapViewport] = useState<MapViewportSnapshot>(() =>
    openingViewport
      ? withCityCameraAttitude(openingViewport, city.mapView)
      : locationFirstMapView,
  );
  const [areaFocus, setAreaFocus, awaitingFirstFocus] = useCityMapFocus(cityId);
  // The settled view's own edges, published by the canvas on every moveend. The
  // centre alone cannot answer what the view is OVER, which is what a place
  // name claims (see areaClaimedByViewport). Null until the map first settles,
  // and a map that has not settled claims no place.
  const [mapBounds, setMapBounds] = useState<MapBounds | null>(null);
  const placeContext = mapPlaceContext({
    placeArrivalName: session.arrival.placeName, nationalBrowse: session.ukNationalBrowse,
    center: mapViewport.center, city, viewportSettled: mapBounds !== null,
  });
  // A London drink lens suspends local pins. Use it only for a London price question.
  const namedPintsAvailable = isLondon && experienceLens === "all" &&
    (!placeContext.baseLedChrome || readMapSearchView(storedFilters.query).priceCity === "london");
  const { filters, setViewFilters } = useSearchViewFilters(storedFilters, setFilters, namedPintsAvailable);
  const { ids: lastOrdersIds, reading: lastOrdersReading, failed: lastOrdersFailed } = useLastOrdersVenueIds(
    filters.lastOrders === true,
  );
  // First-party Wetherspoon directory for Open now hours. Loaded once; match is
  // name+distance only and never invents hours for unmatched pubs.
  const [wetherspoonsDirectoryPubs, setWetherspoonsDirectoryPubs] = useState<
    WetherspoonsPub[] | null
  >(null);
  // Asked for ONLY by the filter that reads it. The directory is 2.1 MB of
  // national opening times and `openNowStateById` below is its one and only
  // reader, so with Open now off every one of those bytes was spent on an
  // answer nothing asked: measured on the audit's own phone rig it was the
  // single largest response on a cold `/map`, 2098 KB of the route's 9092 KB.
  // It used to be HELD until the canvas handed over, which kept it off the
  // first pin's wire but still spent it on every reader. Holding was the right
  // rule for a lane the map really draws; this one is a filter's own read.
  // `null` already means "not loaded yet" everywhere downstream, so a reader
  // who turns the filter on sees the map narrow as the hours land, which is
  // what a reader arriving with Open now already on has always seen.
  useEffect(() => {
    if (!filters.openNow) return;
    let cancelled = false;
    loadWetherspoonsDirectory()
      .then((directory) => {
        if (!cancelled) setWetherspoonsDirectoryPubs(directory.pubs);
      })
      .catch(() => {
        if (!cancelled) setWetherspoonsDirectoryPubs([]);
      });
    return () => {
      cancelled = true;
    };
  }, [filters.openNow]);
  // The Spoons value lens. Off unless the arrival asked for it by name, which is
  // `/map?lens=spoons`, the door every link off /spoons-value carries. This
  // component is a dynamic import with ssr:false, so the query is honestly
  // readable in the initializer and there is no server render to disagree with.
  //
  // Its lane is still fetched only once the lens is on, so a cold /map pays
  // nothing for it: this is not one of the streams lib/mapFirstPinStreams.ts
  // holds, because nothing asks for it until a reader arrives under it or the
  // map has drawn the control to switch it over.
  const [spoonsValueOn, setSpoonsValueOn] = useState(() =>
    spoonsValueLensRequested(currentSearch()),
  );
  const [spoonsValueRead, setSpoonsValueRead] = useState<SpoonsValueLensState>(() =>
    spoonsValueReadForToggle(spoonsValueLensRequested(currentSearch())),
  );
  const [spoonsValueLaneRead, setSpoonsValueLaneRead] =
    useState<SpoonsValuePinLane | null>(null);
  // OFF is DERIVED rather than written back (lib/spoonsValue.ts owns the rule).
  const { lens: spoonsValueLens, lane: spoonsValueLane } = spoonsValueLensView(
    spoonsValueOn,
    spoonsValueRead,
    spoonsValueLaneRead,
  );
  useEffect(() => {
    if (!spoonsValueOn) return;
    let cancelled = false;
    loadSpoonsValueLane()
      .then((lane) => {
        if (cancelled) return;
        setSpoonsValueRead({
          status: lane.status,
          modalMilliunits: lane.modalMilliunits,
        });
        setSpoonsValueLaneRead(
          lane.status === "ready"
            ? { byVenueId: lane.byVenueId, modalMilliunits: lane.modalMilliunits }
            : null,
        );
      })
      .catch(() => {
        if (cancelled) return;
        setSpoonsValueRead({ status: "unavailable", modalMilliunits: null });
        setSpoonsValueLaneRead(null);
      });
    return () => {
      cancelled = true;
    };
  }, [spoonsValueOn]);
  const [settledMapBoundsCityId, setSettledMapBoundsCityId] =
    useState<CityId | null>(null);
  // Layer choices restore with the session: a returning visit keeps the Tube/
  // Rail/Parks chips it left on rather than resetting to viewport defaults.
  const [poiHidden, setPoiHidden] = useState(
    () => restoredMobileSession?.poiHidden ?? defaultPoiHiddenForViewport(),
  );
  const [venueKindVisibility, setVenueKindVisibility] = useState(
    () => defaultVenueKindVisibility(cityId),
  );
  const [nearbyMapResult, setNearbyMapResult] = useState<NearbyMapResult | null>(null);
  const [nearbyRequestToken, setNearbyRequestToken] = useState(0);
  const [nearbyLoadedPoint, setNearbyLoadedPoint] = useState<{
    loader: SlimShardLoader;
    generation: number;
    lat: number;
    lng: number;
    radiusKm: number;
    city: CityId;
  } | null>(null);
  // Issue #15 story bands: the active band id ("" = none), seeded from the URL
  // and synced back so a band link reproduces. The band overlay + picker live
  // inside PubMapCanvas; PubMap only owns the shareable state.
  const [activeBandId, setActiveBandId] = useState<string>(seed.bandId);
  // "Show saved only": a viewer convenience that narrows the map + list to venues
  // this device has saved. The toggle lives here (ControlRail renders it); the
  // saved-id set is read lazily and re-read on each toggle so a just-saved venue
  // appears without a reload. localStorage-only for the signed-out demo — that's
  // fine, this is a per-viewer view, not shared state.
  const [savedOnly, setSavedOnly] = useState(false);
  const [savedIds, setSavedIds] = useState<Set<string>>(() =>
    typeof window === "undefined" ? new Set<string>() : new Set(getSaved().map((entry) => entry.venueId)),
  );
  useEffect(() => {
    if (getSaved().length === 0) return;
    let cancelled = false;
    void readSavedVenueIds().then((ids) => {
      if (!cancelled) setSavedIds(ids);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const { readerPosition, visible: showMapArrivalCard, welcome: showMapWelcome } = useMapArrivalCard({
    mobile: mobileViewport, cityId, explicitIntent: session.explicitArrivalIntent,
    onLocationExposure: invalidatePrivateCamera,
    pinsRevealed,
    recoveryToastActive: mapSoftRetryActive,
    search: arrivalSearch,
  });
  const {
    logIntentFallbackVisible,
    setLogIntentFallbackVisible,
    clearLogIntent,
    restoreLogIntent,
    logIntentPrice,
    hasReactiveLogIntent,
    hasCategoryPriceIntent,
  } = useMapLogRequest(searchParams, setFilters);
  const [mapListOpenRequested, setMapListOpen] = useState(() => mapListOpenFromSearch(currentSearch()));
  // From 1024px the list beside the map IS the venue list (MapSplitList), so
  // the floating List view never opens over the map there.
  const mapListOpen = floatingMapListOpen(mapListOpenRequested, railViewport);
  const [chosenListSort, setMapListSortMode] = useState<MapVenueListSortMode | null>(null);
  const [visibleVenueState, setVisibleVenueState] = useState<{
    cityId: CityId;
    curatedVenueIds: string[];
    ukBasePubIds: string[];
    londonRestaurantIds: string[];
    projectionVenues: Venue[];
  } | null>(null);
  const [renderedMapState, setRenderedMapState] =
    useState<MapRenderedState>(EMPTY_MAP_RENDERED_STATE);
  const [basemapProvider, setBasemapProvider] = useState<BasemapProvider | null>(null);
  const handleRenderedMapStateChange = useCallback(
    (next: MapRenderedState) => {
      setRenderedMapState((current) =>
        sameMapRenderedState(current, next) ? current : next,
      );
    },
    [],
  );
  const baseVenues = useMemo(
    () => mergeLazyDetailPins(slimPins, detailById),
    [slimPins, detailById],
  );

  // A shared crawl may name cell-pack venues that are outside the opening
  // viewport. Resolve those stops through the existing detail lane so the
  // route is real on first paint instead of silently dropping unavailable
  // rows while the spatial loader quite correctly stays viewport-scoped.
  const seededRouteIds = seed.builtIds;
  useEffect(() => {
    const knownIds = new Set(baseVenues.map((venue) => venue.id));
    const missingRouteIds = seededRouteIds.filter(
      (id) => !knownIds.has(id) && !isUkBaseId(id),
    );
    if (missingRouteIds.length === 0) return;
    let cancelled = false;
    void Promise.all(missingRouteIds.map((id) => warmVenueDetail(id))).then(
      (results) => {
        if (cancelled) return;
        const found = results.flatMap((result) =>
          result.status === "found" ? [result.venue] : [],
        );
        if (found.length === 0) return;
        setDetailById((current) => {
          const next = new Map(current);
          let changed = false;
          for (const venue of found) {
            if (next.get(venue.id) === venue) continue;
            next.set(venue.id, venue);
            changed = true;
          }
          return changed ? next : current;
        });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [setDetailById, baseVenues, seededRouteIds]);

  // Community price submissions ("tap a pub, log tonight's price"). Merging the
  // freshest submission into the SAME venueSignals map the pins, the venue list
  // and the sheet already read is the whole restamp: one merge here and every
  // surface shows the price the viewer just logged, with no map-canvas change.
  //
  // The merge accepts fresh corroborated prices, and the freshest account price
  // where the venue has only an estimate. The sheet reads all submissions.
  const communityPrices = useCommunityPrices(cityId);
  const { loadVenue: loadVenuePrices } = communityPrices;
  const rereadVenuePrices = useCallback((venueId: string) => loadVenuePrices(venueId, true), [loadVenuePrices]);
  // Community Pint Drops: fetch/submit/report state lives in the hook.
  // City-scoped so Manchester demo seeds colour Manchester pins without
  // leaking into the London feed/landing.
  const pintDrops = usePintDrops(cityId, baseVenues, logIntentPrice, rereadVenuePrices);
  const {
    dropsByVenueId,
    venueSignals: dropSignals,
    refreshVenueDrops,
    closeComposer,
    setComposerOpen,
  } = pintDrops;
  const loadNoAlcoholPriceIndex = communityPrices.loadNoAlcoholIndex;
  const loadProvisionalBaseVenues =
    communityPrices.loadProvisionalBaseVenues;
  const loadDrinkCategoryIndex = communityPrices.loadDrinkCategoryIndex;
  // `other` is submittable but never lensable, so it selects no map lens: its
  // pins would print a figure labelled with a name that identifies no drink.
  const { mapDrinkLensCategory } = mapDrinkLensSelection({
    drinkCategory: filters.drinkCategory,
    experienceLens,
    isMapLensDrinkCategory,
    activeDrinkLane,
    defaultDrinkLane: DEFAULT_DRINK_LANE,
  });
  // The lane the reader put the map under, as the lane controls print it. An
  // experience view owns the map instead, and it stands the drink refinements
  // down, so the lane reads as the resting pint lane while one is on rather
  // than naming a drink the pins are not showing.
  const activeMapDrinkLane: DrinkCategory = mapDrinkLensSelection({
    drinkCategory: filters.drinkCategory,
    experienceLens,
    isMapLensDrinkCategory,
    activeDrinkLane,
    defaultDrinkLane: DEFAULT_DRINK_LANE,
  }).activeMapDrinkLane;
  useEffect(() => {
    if (mapDrinkLensCategory) {
      loadDrinkCategoryIndex(mapDrinkLensCategory);
    }
  }, [loadDrinkCategoryIndex, mapDrinkLensCategory]);
  // The Shoreditch coffee pilot (lib/coffeePilot.ts) draws its cafes while the
  // coffee lane owns a London map, and resolves a selected `venue-osm-` id to
  // its cafe, so a reloaded ?sel= link under the coffee lane still opens that
  // cafe's sheet.
  const coffeePilotLensOn = isLondon && mapDrinkLensCategory === "coffee";
  const coffeePilot = useCoffeePilotCafes(coffeePilotLensOn, drinkMaxPence);
  // Whichever cross-venue index is answering the map right now reports its own
  // completeness, so the price key never claims a read it did not finish.
  const communityDrinkIndexStatus: CategoryPriceIndexStatus = useMemo(
    () =>
      drinkIndexStatusFor(
        mapDrinkLensCategory,
        experienceLens,
        communityPrices.drinkCategoryIndexStatus,
        communityPrices.noAlcoholIndexStatus,
      ),
    [
      mapDrinkLensCategory,
      experienceLens,
      communityPrices.drinkCategoryIndexStatus,
      communityPrices.noAlcoholIndexStatus,
    ],
  );
  const pintsNameable = namedPintsAvailable && activeMapDrinkLane === "beer";
  const brandLens = useNamedBeerLens(pintsNameable ? filters.drinkBrand : null);
  const ciderLens = useCiderLens(pintsNameable && !filters.drinkBrand && pourLaneFor("beer", filters.drinkSubtype) === "cider");
  const namedBeer = brandLens ?? ciderLens;
  const { retry: retryListedPrices, namedServingBudget, budgetReadStatus, listedStatus, drinkLensPrices, filterVenues: filterDrinkBudgetVenues, capActive, budgetLane, activeBudgetPence, onClear: clearBudget } = usePourBudgetMap(mapDrinkLensCategory, communityPrices.byVenueId, drinkMaxPence, { cityId, drinkSubtype: filters.drinkSubtype, activeLane: activeMapDrinkLane, maxPrice: filters.maxPrice, namedBeer, query: filters.query, experienceLensActive: experienceLens !== "all", setDrinkMaxPence, setFilters });
  const drinkIndexStatus = namedBeer?.status ?? combinedDrinkIndexStatus(communityDrinkIndexStatus, listedStatus, namedServingBudget);
  // A phone list opens on the lowest price once the reader names a drink or a limit, until they choose an order.
  const mapListSortMode = chosenListSort ?? (mobileViewport && (namedBeer || usesDrinkPriceList(activeMapDrinkLane, experienceLens, activeBudgetPence)) ? "cheapest" : "nearest");
  // "Closest" means closest to the reader. Until the phone knows where that is, it is the middle of the map.
  const phoneListOrigin = useMemo<[number, number]>(() => mobileViewport && userLocation ? [userLocation.lng, userLocation.lat] : mapViewport.center, [mapViewport.center, mobileViewport, userLocation]);
  // The coffee lens lists the same capped cafes its pins draw, and calls no list empty before the pilot answers.
  const coffeeInView = useMemo(() => coffeePilotLensOn ? coffeePilotCafesInView(coffeePilot.listRows, mapBounds) : null, [coffeePilotLensOn, coffeePilot.listRows, mapBounds]);
  const coffeeRowsInView = useMemo(() => coffeeInView && withinReachOfCentre(coffeeInView, mapViewport.center, (cafe) => [cafe.lng, cafe.lat]), [coffeeInView, mapViewport.center]);
  const listLensStatus = coffeePilotLensOn && coffeePilot.status !== "ready" ? coffeePilotLensStatus(coffeePilot.status) : drinkIndexStatus;
  const noAlcoholLensPrices = useMemo(
    () =>
      trustedNoAlcoholLensPrices(
        communityPrices.byVenueId,
      ),
    [communityPrices.byVenueId],
  );
  // Live map pins (issue #37): refetch the drops layer on a new-drop signal (or
  // a 30s poll when realtime is unavailable). Self-contained, signal-only.
  useLiveDrops(pintDrops.refreshAllDrops);

  // London uses the same menu prices for a saved pint and one picked by hand.
  const pinFavoritePint = isLondon || activeMapDrinkLane !== "beer" ? null : filters.drinkBrand || null;

  return {
    storedFilters, setFilters, drinkMaxPence, setDrinkMaxPence, filters, setViewFilters, lastOrdersIds,
    lastOrdersReading, lastOrdersFailed, wetherspoonsDirectoryPubs, spoonsValueOn, setSpoonsValueOn,
    setSpoonsValueRead, spoonsValueLens, spoonsValueLane, experienceLens, setExperienceLens, mapViewport,
    placeContext, setMapViewport, areaFocus, setAreaFocus, awaitingFirstFocus, mapBounds, setMapBounds,
    settledMapBoundsCityId, setSettledMapBoundsCityId, poiHidden, setPoiHidden, venueKindVisibility,
    setVenueKindVisibility, nearbyMapResult, setNearbyMapResult, nearbyRequestToken, setNearbyRequestToken,
    nearbyLoadedPoint, setNearbyLoadedPoint, activeBandId, setActiveBandId, favoritePint, pinFavoritePint,
    setFavoritePintState, savedOnly, setSavedOnly, savedIds, setSavedIds, nearbyLoading, setNearbyLoading,
    userLocation, setUserLocation, readerPosition, showMapArrivalCard, showMapWelcome, logIntentFallbackVisible,
    setLogIntentFallbackVisible, clearLogIntent, restoreLogIntent, hasReactiveLogIntent,
    hasCategoryPriceIntent, setMapListOpen, mapListOpen, mapListSortMode, setMapListSortMode,
    visibleVenueState, setVisibleVenueState, renderedMapState, basemapProvider, setBasemapProvider,
    handleRenderedMapStateChange, baseVenues, pintDrops, dropsByVenueId, dropSignals, refreshVenueDrops,
    closeComposer, setComposerOpen, communityPrices, loadNoAlcoholPriceIndex, loadProvisionalBaseVenues,
    loadDrinkCategoryIndex, mapDrinkLensCategory, activeMapDrinkLane, coffeePilotLensOn, coffeePilot,
    retryListedPrices, namedServingBudget, budgetReadStatus, listedStatus, drinkLensPrices,
    filterDrinkBudgetVenues, capActive, budgetLane, activeBudgetPence, clearBudget, drinkIndexStatus,
    coffeeInView, coffeeRowsInView, listLensStatus, noAlcoholLensPrices, namedBeer, phoneListOrigin,
  };
}
