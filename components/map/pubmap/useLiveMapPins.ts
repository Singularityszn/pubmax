"use client";

import { useMapPinVenues } from "@/components/map/pubmap/useMapPinVenues";
import { useEffect, useMemo, useRef, useState } from "react";
import { provisionalPintDropVenueIds } from "@/lib/venues";
import { NO_PINT_PRICE_CAP } from "@/lib/pintPriceCapValue";
import { mapFiltersNeedVenueFacts, withForcedVenue } from "@/lib/filterMapVenues";
import type { NearMeFilterRead, NearMeFilters } from "@/lib/nearMeFilteredPints";
import { openNowStatesForVenues } from "@/lib/openNow";
import { venuesWithinPintCap } from "@/lib/pintCapMatches";
import { type WetherspoonsMatchVenue } from "@/lib/wetherspoonsMatch";
import { parsePriceUpdates, type PriceUpdate } from "@/lib/priceUpdates";
import { NEAR_ME_MAP_MIN_VENUES, nearMeMapVenues, withinNearMeRing } from "@/lib/nearMeMapFrame";
import { type PhoneMapVenueListInput } from "@/lib/mapPhoneVenueList";
import { drinkListOptionsFor } from "@/lib/mapDrinkList";
import { useMapLoadTiming } from "@/components/map/useMapLoadTiming";
import { mergeCommunityPriceSignals, provisionalCommunityPriceVenueIds, provisionalVenueIdKey, provisionalVenueIdsFromKey } from "@/components/map/communityPriceSignals";
import { usePublicPriceVenues } from "@/components/map/pubmap/usePublicPriceVenues";
import { usePinPriceStandings } from "@/components/map/pubmap/usePinPriceStandings";
import { useMapPriceBandVenues } from "@/components/map/pubmap/useMapPriceBandVenues";
import { venuesInNearbyMembership } from "@/lib/mapNearbyMembership";
import { withPinPrices } from "@/lib/mapPinPrice";
import { mapListBaseStatus as listBaseStatus } from "@/lib/mapPriceAreas";
import { useMapVenueListVenues } from "@/components/map/pubmap/useMapVenueListVenues";
import { type CityId } from "@/lib/cities";
import { isUkBaseId, type UkBasePub, type UkBaseStreamStatus } from "@/lib/ukBasePubs";
import { publishedOrLoadedZoneIndex } from "@/lib/zones";
import { filtersForDrinkPriceLens, filtersForExperienceLens, filterVenuesForExperienceLens, lensPricesForVenues } from "@/lib/mapExperienceLens";
import { ukBaseKindFilter } from "@/lib/ukBaseKindFilter";
import { filterVenuesByKind, hiddenVenueKinds, isPubVenue } from "@/lib/venueKindFilters";
import { type ExplorePin } from "@/components/mobile/ExploreMapDock";
import { activeLensPricesFor, mapPinFilters } from "@/lib/pubMap";
import { activeLensNounFor } from "@/components/map/pubmap/mapSessionSupport";
import type { useMapSession } from "./useMapSession";
import type { useMapPriceInputs } from "./useMapPriceInputs";
import type { useMapViewportData } from "./useMapViewportData";
import type { MapEntry } from "./useMapSession";

/** Camera-settle debounce before one viewport's base pubs are read for marks. */
const PROVISIONAL_BASE_SETTLE_MS = 1_000;
/**
 * How long a `?sel=venue-uk-*` arrival may hold that read back while it waits
 * for its own pin to stream in. Bounded on purpose: an id the current shards no
 * longer carry never arrives, and an unbounded wait would mute every base mark
 * for the rest of the session.
 */
const PROVISIONAL_BASE_RESTORE_WAIT_MS = 8_000;
export function useLiveMapPins(
  cityId: CityId,
  zonePintIndex: MapEntry["zonePintIndex"],
  session: ReturnType<typeof useMapSession>,
  inputs: ReturnType<typeof useMapPriceInputs>,
  viewport: ReturnType<typeof useMapViewportData>,
) {
  const {
    mobileViewport, ukBaseRestore, selectedVenueId, searchPickedVenueId, liveMap,
  } = session;
  const {
    filters, lastOrdersIds, lastOrdersReading, lastOrdersFailed, wetherspoonsDirectoryPubs, experienceLens, mapViewport, venueKindVisibility, setVenueKindVisibility,
    nearbyMapResult, pinFavoritePint: favoritePint, savedOnly, savedIds, mapListSortMode, visibleVenueState, baseVenues,
    dropsByVenueId, dropSignals, communityPrices, loadProvisionalBaseVenues, mapDrinkLensCategory,
    activeMapDrinkLane, drinkLensPrices, filterDrinkBudgetVenues, namedServingBudget, capActive, activeBudgetPence,
    coffeeInView, coffeeRowsInView, listLensStatus, noAlcoholLensPrices, drinkIndexStatus, namedBeer, phoneListOrigin,
  } = inputs;
  const {
    recoveryView, mapRecoverySlow,
  } = viewport;

  // Sourced price-refresh layer (issue #23): London-only JSON; community drops
  // always outrank it inside mergePriceUpdates. Skip the fetch for other cities
  // and ignore any stale London updates while viewing them (no setState clear).
  const [priceUpdates, setPriceUpdates] = useState<PriceUpdate[]>([]);
  useEffect(() => {
    if (cityId !== "london") return;
    let cancelled = false;
    fetch("/data/price_updates/latest.json")
      .then((response) => (response.ok ? response.json() : null))
      .then((raw) => {
        if (cancelled || !raw) return;
        setPriceUpdates(parsePriceUpdates(raw));
      })
      .catch(() => {
        // No update file (or bad JSON) — baseline + community prices stand.
      });
    return () => {
      cancelled = true;
    };
  }, [cityId]);

  const venues = usePublicPriceVenues(baseVenues, dropsByVenueId, priceUpdates, cityId);
  const pubVenues = useMemo(() => venues.filter(isPubVenue), [venues]);
  const venueById = useMemo(() => new Map(venues.map((v) => [v.id, v])), [venues]);
  // Field time-to-pins for this visit (map_load_timing, consent-gated).
  useMapLoadTiming(venues.length);
  // Zone pint index (nearest-station fare zone medians) for the zone picker and
  // the venue sheet's area compare. The published index covers every priced pub,
  // so the strip's numbers do not shift as the user filters, pans or waits for
  // more venues to load, and they match /pint-index. The loaded venues are only
  // the fallback for a page that was handed no published index.
  const zoneIndex = useMemo(
    () => publishedOrLoadedZoneIndex(zonePintIndex, pubVenues),
    [zonePintIndex, pubVenues],
  );
  const venueSignals = useMemo(() => mergeCommunityPriceSignals(dropSignals, communityPrices.freshestByVenueId, venues, zoneIndex), [dropSignals, communityPrices.freshestByVenueId, venues, zoneIndex]);
  const searchVenues = useMemo(() => withPinPrices(venues, venueSignals), [venues, venueSignals]);
  // The OTHER half of the same loop: the pubs whose first report is in but not
  // yet confirmed. Ungated on purpose - a first submitter has to see the map
  // change under their thumb, or there is no reason to log a second price
  // (captain decision 2026-07-26). It rides BESIDE the merge above, never
  // through it: this set paints a badge, and the price a pin claims still comes
  // only from the gated signals.
  //
  // Its REACH is whatever the community-price layer has loaded: the current
  // city's beer index after first paint, plus each sheet you open
  // (useCommunityPrices.loadVenue). A national base pub is outside the city
  // index, so until its sheet opens its mark comes from the viewport read below.
  //
  // Combined through a membership KEY rather than straight into a Set, because
  // this set's identity is load-bearing: it reaches the base layer's `publish`,
  // where a new Set tears the viewport stream down and re-`setData`s every base
  // pin. `freshestByVenueId` is rebuilt on every `loadVenue` - that is, on every
  // curated sheet open - so allocating per render would restream the whole base
  // layer each time anyone tapped a pin.
  const provisionalVenueIdKeyValue = useMemo(() => {
    const local = provisionalCommunityPriceVenueIds(
      communityPrices.freshestByVenueId, dropSignals, venues, zoneIndex,
    );
    const combined = new Set(local);
    for (const venueId of communityPrices.provisionalBaseVenueIds) {
      // A locally loaded or optimistic row is newer than the viewport read.
      // Its absence from `local` means it paints, so it
      // actively overrides a stale provisional id from the batch response.
      if (!communityPrices.freshestByVenueId.has(venueId)) {
        combined.add(venueId);
      }
    }
    // The Pint Drop lane feeds the same mark: a lone drop no longer
    // paints a band or prints a figure (corroboratedPriceDrop gate), so its
    // first submitter sees the map change HERE instead — visibility without
    // authority, the same deal community submissions get.
    for (const venueId of provisionalPintDropVenueIds(dropsByVenueId)) {
      combined.add(venueId);
    }
    return provisionalVenueIdKey(combined);
  }, [
    communityPrices.freshestByVenueId,
    communityPrices.provisionalBaseVenueIds,
    dropsByVenueId, dropSignals, venues, zoneIndex,
  ]);
  const provisionalVenueIds = useMemo(
    () => provisionalVenueIdsFromKey(provisionalVenueIdKeyValue),
    [provisionalVenueIdKeyValue],
  );

  // Base narrowing: the existing filter pipeline (story filters, price, query,
  // pint-drops). Favorite-pint re-prices inside PubMapCanvas and never changes
  // membership, so it isn't part of this set.
  const effectiveMapFilters = useMemo(
    () =>
      filtersForDrinkPriceLens(
        filtersForExperienceLens(namedBeer ? { ...filters, drinkBrand: "", maxPrice: NO_PINT_PRICE_CAP } : filters, experienceLens),
        mapDrinkLensCategory,
      ),
    [experienceLens, filters, mapDrinkLensCategory, namedBeer],
  );
  const openNowStateById = useMemo(() => {
    if (!wetherspoonsDirectoryPubs || !filters.openNow) return null;
    const matchVenues: WetherspoonsMatchVenue[] = venues.map((venue) => ({
      id: venue.id,
      name: venue.name,
      lat: venue.latitude,
      lng: venue.longitude,
    }));
    return openNowStatesForVenues(matchVenues, wetherspoonsDirectoryPubs);
  }, [venues, wetherspoonsDirectoryPubs, filters.openNow]);

  const pinVenues = useMapPinVenues({
    venues,
    mapFilters: effectiveMapFilters,
    venueSignals,
    openNowStateById,
    savedOnly,
    savedIds,
    lastOrdersIds,
  });
  const budgetPinVenues = useMemo(() => filterDrinkBudgetVenues(pinVenues), [filterDrinkBudgetVenues, pinVenues]);

  const nearMeVenues = useMemo(
    () => venuesWithinPintCap(budgetPinVenues, effectiveMapFilters.maxPrice, venueSignals),
    [budgetPinVenues, effectiveMapFilters.maxPrice, venueSignals],
  );
  const nearMeAround = useMemo(
    () => nearbyMapResult ? nearMeMapVenues(nearbyMapResult.location.lat, nearbyMapResult.location.lng, nearMeVenues) : [],
    [nearMeVenues, nearbyMapResult],
  );

  const nearMeIds = useMemo(() => {
    if (!nearbyMapResult) return new Set<string>();
    const { lat, lng } = nearbyMapResult.location;
    // Pubs over the budget can fill the ring. The counted pubs are drawn as well, however far out they are.
    return new Set([...nearMeMapVenues(lat, lng, budgetPinVenues), ...nearMeAround].map((venue) => venue.id));
  }, [budgetPinVenues, nearMeAround, nearbyMapResult]);
  const [nearMeListed, setNearMeListed] = useState<readonly string[] | null>(null);
  // The price list can look past those pubs. A string, so a list that is already drawn changes no pin.
  const listedFartherOut = (nearMeListed ?? []).filter((id) => !nearMeIds.has(id)).join();

  const nearbyMapResultForView = useMemo(() => {
    if (!nearbyMapResult) return null;
    const { location } = nearbyMapResult;
    const nextIds = [...nearMeIds, ...(listedFartherOut ? listedFartherOut.split(",") : [])];
    const nextStrategy = withinNearMeRing(location, budgetPinVenues) >= NEAR_ME_MAP_MIN_VENUES
      ? "within-radius"
      : "nearest-20";
    const sameIds = nearbyMapResult.venueIds.length === nextIds.length &&
      nearbyMapResult.venueIds.every((id, index) => id === nextIds[index]);
    if (sameIds && nearbyMapResult.strategy === nextStrategy) return nearbyMapResult;
    return { ...nearbyMapResult, venueIds: nextIds, strategy: nextStrategy };
  }, [budgetPinVenues, listedFartherOut, nearMeIds, nearbyMapResult]);

  // Deep-links from /pubs (?sel=) must still paint the pin even if a filter
  // would otherwise hide a scraped gazetteer pub.
  const mapMembershipVenues = useMemo(
    () => venuesInNearbyMembership(budgetPinVenues, nearbyMapResultForView),
    [budgetPinVenues, nearbyMapResultForView],
  );
  const experienceVisibleMapVenues = useMemo(
    () =>
      filterVenuesForExperienceLens(
        mapMembershipVenues,
        experienceLens,
        noAlcoholLensPrices,
      ),
    [experienceLens, mapMembershipVenues, noAlcoholLensPrices],
  );
  const kindVisibleMapVenues = useMemo(
    () => filterVenuesByKind(experienceVisibleMapVenues, venueKindVisibility),
    [experienceVisibleMapVenues, venueKindVisibility],
  );
  const openedVenueId = selectedVenueId || (filters.query.trim() ? searchPickedVenueId : "");
  const openedBaseId = isUkBaseId(openedVenueId) ? openedVenueId : "";
  const baseKindFilter = useMemo(
    () => ukBaseKindFilter(venueKindVisibility, experienceLens, venueById, openedBaseId),
    [experienceLens, openedBaseId, venueById, venueKindVisibility],
  );
  const priceBanded = useMapPriceBandVenues(kindVisibleMapVenues, mobileViewport && experienceLens === "all" && mapDrinkLensCategory === null && !favoritePint && !namedBeer, venueSignals);
  const waitsOnDrinks = namedServingBudget || namedBeer !== null || experienceLens === "no-alcohol";
  const nearMeRead = useMemo<NearMeFilterRead>(() => {
    if (lastOrdersReading || lastOrdersFailed) return { of: "hours", state: lastOrdersFailed ? "failed" : "reading" };
    if (!waitsOnDrinks || drinkIndexStatus === "ready" || drinkIndexStatus === "partial") return null;
    return { of: "drinks", state: drinkIndexStatus === "degraded" ? "failed" : "reading" };
  }, [drinkIndexStatus, lastOrdersFailed, lastOrdersReading, waitsOnDrinks]);
  const nearMeFilters = useMemo<NearMeFilters>(() => ({
    matching: nearMeVenues,
    loaded: venueById,
    experienceLens,
    noAlcoholPrices: noAlcoholLensPrices,
    priceBand: priceBanded.choice,
    namedBeer,
    needsLoadedFacts: namedServingBudget || namedBeer !== null || mapFiltersNeedVenueFacts(effectiveMapFilters),
    openNow: effectiveMapFilters.openNow,
    maxPrice: effectiveMapFilters.maxPrice,
    savedIds: savedOnly ? savedIds : null,
    pubsShown: venueKindVisibility.pub,
    read: nearMeRead,
  }), [effectiveMapFilters, experienceLens, namedBeer, namedServingBudget, nearMeRead, nearMeVenues, noAlcoholLensPrices, priceBanded.choice, savedIds, savedOnly, venueById, venueKindVisibility.pub]);
  // The list answers one place and one set of filters. When either changes, its pubs leave the map until it
  // answers again. A closed sheet changes neither, so the pub the reader just picked out stays drawn.
  const nearMeAsked = JSON.stringify([namedBeer?.id, nearbyMapResult?.location, mapPinFilters(effectiveMapFilters), experienceLens, mapDrinkLensCategory,
    activeBudgetPence, priceBanded.choice, lastOrdersIds !== null, savedOnly, venueKindVisibility.pub]);
  const [nearMeListedFor, setNearMeListedFor] = useState(nearMeAsked);
  if (nearMeListedFor !== nearMeAsked) {
    setNearMeListedFor(nearMeAsked);
    setNearMeListed(null);
  }
  const countedNearMe = useMemo(
    () => filterVenuesByKind(filterVenuesForExperienceLens(nearMeAround, experienceLens, noAlcoholLensPrices), venueKindVisibility),
    [experienceLens, nearMeAround, noAlcoholLensPrices, venueKindVisibility],
  );
  const nearMeBanded = useMapPriceBandVenues(countedNearMe, priceBanded.choice !== null, venueSignals).venues;
  // Outside our cities the sheet lists local pubs that this map does not hold, so the count takes them from the sheet.
  // Until the sheet answers, no pub counted here is not yet a 0.
  const nearMeCount = useMemo(() => new Set([...nearMeBanded.map((venue) => venue.id), ...nearMeListed ?? []]).size || (nearMeListed && 0), [nearMeBanded, nearMeListed]);
  const canvasVenues = useMemo(
    () => withForcedVenue(priceBanded.venues, venueById, openedVenueId),
    [priceBanded.venues, venueById, openedVenueId],
  );
  const pinPriceStandings = usePinPriceStandings(canvasVenues, venueSignals, zoneIndex, favoritePint, capActive, effectiveMapFilters.maxPrice);
  const experienceLensPrices = useMemo(
    () => (experienceLens === "all" ? null : lensPricesForVenues(canvasVenues, experienceLens, noAlcoholLensPrices)),
    [canvasVenues, experienceLens, noAlcoholLensPrices],
  );
  const activeLensPrices = activeLensPricesFor(experienceLens, drinkLensPrices, experienceLensPrices);
  // The name a heading wears is not always the name a sentence wants: the
  // no-alcohol lens is titled with a negative, and "no no-alcohol price
  // logged" hides the one fact that is about the pub.
  const activeLensNoun = namedBeer?.label ?? activeLensNounFor(mapDrinkLensCategory, experienceLens, filters.drinkSubtype);
  const { inView: cityVenuesInView, listed: mapVenueListVenues } = useMapVenueListVenues({ cityId, venues: kindVisibleMapVenues, visible: visibleVenueState, stalled: mapRecoverySlow, recoveryCentre: recoveryView.center, centre: mapViewport.center });
  const phoneDrinkList = useMemo(() => {
    const options = namedBeer ? { maxDrinkPence: activeBudgetPence, noun: namedBeer.label, status: namedBeer.status }
      : drinkListOptionsFor(activeMapDrinkLane, experienceLens, activeBudgetPence, activeLensNoun, listLensStatus);
    return options && { ...options, sort: mapListSortMode };
  }, [activeBudgetPence, activeLensNoun, activeMapDrinkLane, experienceLens, listLensStatus, mapListSortMode, namedBeer]);
  const mapVenueListInput = useMemo<PhoneMapVenueListInput>(
    () => [mapVenueListVenues, phoneListOrigin, undefined, activeLensPrices,
      activeLensNoun ?? undefined, listLensStatus, mapListSortMode, venueSignals,
      zoneIndex, effectiveMapFilters.maxPrice, phoneDrinkList, coffeeRowsInView],
    [activeLensNoun, activeLensPrices, coffeeRowsInView, listLensStatus, mapListSortMode,
      effectiveMapFilters.maxPrice, phoneDrinkList,
      mapVenueListVenues, phoneListOrigin, venueSignals, zoneIndex],
  );
  const [explorePin, setExplorePin] = useState<ExplorePin>();
  const [renderedBasePubs, setRenderedBasePubs] = useState<UkBasePub[]>([]);
  const [ukBaseStatus, setUkBaseStatus] =
    useState<UkBaseStreamStatus>("loading");
  /** Resident streamed base pubs (padded viewport), for map-search name match. */
  const [residentUkBasePubs, setResidentUkBasePubs] = useState<UkBasePub[]>([]);
  const mapListBaseStatus = listBaseStatus(ukBaseStatus, (coffeeInView ?? cityVenuesInView).length, (coffeeRowsInView ?? mapVenueListVenues).length);
  // An area states its lowest listed pint. It cannot say which of its pubs pass any other filter.
  const priceAreasApply = !savedOnly && !namedBeer && !effectiveMapFilters.openNow && !priceBanded.narrowed && !mapFiltersNeedVenueFacts(effectiveMapFilters);
  const hiddenOverview = ukBaseStatus === "zoom_required" && baseKindFilter?.hidesOverview ? {
    kinds: hiddenVenueKinds(venueKindVisibility, experienceLens),
    onShow: () => {
      setVenueKindVisibility((held) => ({ ...held, pub: true, bar: true }));
      // The note leaves with its button, so the focus goes to the map.
      liveMap?.getCanvas().focus({ preventScroll: true });
    },
  } : null;
  const provisionalRestoreResolved = useRef(!ukBaseRestore);
  useEffect(() => {
    if (
      !provisionalRestoreResolved.current &&
      renderedBasePubs.some((pub) => pub.id === ukBaseRestore?.id)
    ) {
      provisionalRestoreResolved.current = true;
    }
    // A restore fly can settle through several intermediate viewports. Wait
    // for the last one so one arrival makes one bounded visibility read rather
    // than billing every camera frame that briefly became "settled".
    //
    // The wait is longer while the restore target has not appeared, and it is a
    // WAIT rather than a skip: a `?sel=venue-uk-*` link whose pub a later OSM
    // shard rebuild dropped never becomes visible, and refusing to read until
    // it does would silently cost the whole session every base mark, not just
    // that pin's.
    const timer = setTimeout(
      () => {
        provisionalRestoreResolved.current = true;
        loadProvisionalBaseVenues(renderedBasePubs.map((pub) => pub.id));
      },
      provisionalRestoreResolved.current
        ? PROVISIONAL_BASE_SETTLE_MS
        : PROVISIONAL_BASE_RESTORE_WAIT_MS,
    );
    return () => clearTimeout(timer);
  }, [
    loadProvisionalBaseVenues,
    renderedBasePubs,
    ukBaseRestore?.id,
  ]);

  return {
    venues, searchVenues, pubVenues, venueById, zoneIndex, venueSignals, provisionalVenueIds, effectiveMapFilters,
    openNowStateById, nearbyMapResultForView, nearMeFilters, nearMeCount, setNearMeListed, kindVisibleMapVenues, baseKindFilter, hiddenOverview, priceBanded, canvasVenues,
    pinPriceStandings, experienceLensPrices, activeLensPrices, activeLensNoun, mapVenueListVenues,
    mapVenueListInput, explorePin, setExplorePin, renderedBasePubs, setRenderedBasePubs, ukBaseStatus, mapListBaseStatus, priceAreasApply,
    setUkBaseStatus, residentUkBasePubs, setResidentUkBasePubs,
  };
}
