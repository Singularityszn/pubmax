"use client";

import LiveShareStopGate from "@/components/map/liveOverlays/LiveShareStopGate";
import { MapDeals } from "@/components/map/deals/MapDeals";
import { basePubPint } from "@/lib/loggedPints";
import { BudgetContext, mapBudget, UnpricedView } from "@/components/map/twentyBuys/BudgetContext";
import { EuroBudgetContext, type EuroBudget } from "@/components/map/usePintBudgetChoices";
import dynamic from "next/dynamic";
import { Component, type ReactNode } from "react";
import { loadMapCanvas } from "@/components/map/loadMapCanvas";
import { pintBudgetForControls } from "@/lib/mapSearchView";
import { mapFiltersNeedVenueFacts, mapFiltersSuspendUkBasePubs } from "@/lib/filterMapVenues";
import { PIN_MIN_ZOOM } from "@/components/map/canvas/pinZoom";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { hasNationalWalk } from "@/lib/ukNationalBrowse";
import { UK_BOUNDS } from "@/components/map/canvas/mapBounds";
import MapFallbackCard from "@/components/map/MapFallbackCard";
import { selectMapFallbackPubs } from "@/lib/mapFallbackVenues";
import { MapRecoveryProvider } from "@/components/map/MapRecovery";
import { retryMapRecoveryPrices } from "@/lib/mapRecovery";
import { type CoffeePilotCafe } from "@/lib/coffeePilot";
import { MAP_CANVAS_RETRY_LABEL, mapCanvasSlotState, mapCanvasUnavailableHeading, mapCanvasUnavailableLine } from "@/lib/mapCanvasAvailability";
import MapLoadingFrame from "@/components/map/MapLoadingFrame";
import { shouldFitQueryVenuesOnArrival } from "@/lib/mapArrival";
import { openingCameraSettled } from "@/lib/mapCameraFocus";
import { dismissMapFirstVisitArrivalOnMapUse } from "@/lib/mapFirstVisitArrival";
import { withCityCameraAttitude } from "@/lib/mobileShell";
import { londonWeatherCovers } from "@/lib/weatherAreaCoords";
import { useShownPlace } from "@/lib/shownPlaceName";
import type { LiveMapModel } from "./useLiveMap";
import type { ComponentProps } from "react";

const NO_COFFEE_PILOT_CAFES: readonly CoffeePilotCafe[] = [];
// Perf (mobile /map cold-open): MapLibre (~327 KB) lives only in PubMapCanvas
// and its canvas helpers (donutClusters / useMapCamera). Keep it out of the
// PubMap shell chunk so first paint is shell + skeleton; MapLibre parses after
// the dynamic import resolves. Type-only maplibre imports stay static in
// filters/interactions/buildScene. Loading fallback is a full-bleed map-shaped
// plate matching the dark basemap so CLS stays 0 under the existing .mapLoading
// overlay (same absolute inset stage).
// How many pubs the shell lists where the map would be. Same number the
// canvas's own fallback uses, for one reason: it is the same card.
const MAP_SHELL_FALLBACK_VENUE_COUNT = 6;
// Declared out here: the build inlines the loader into LiveMapFrame, where a
// function written in place keeps that first render, and its map, for the session.
function MapCanvasSkeleton() {
  return <div className="mapCanvasWrap mapCanvasSkeleton" aria-hidden="true" data-map-canvas="loading" />;
}
function loadPubMapCanvas() {
  return dynamic(loadMapCanvas, { ssr: false, loading: MapCanvasSkeleton });
}
// A readiness retry needs a fresh component and boundary. A module failure
// instead needs a document reload to clear the bundler's rejected import.
// Cache each attempt's component type to keep ordinary renders stable and
// retain the dynamic import that keeps MapLibre out of this shell chunk.
const pubMapCanvasByAttempt = new Map<number, ReturnType<typeof loadPubMapCanvas>>();
function pubMapCanvasForAttempt(attempt: number) {
  const held = pubMapCanvasByAttempt.get(attempt);
  if (held) return held;
  const built = loadPubMapCanvas();
  pubMapCanvasByAttempt.set(attempt, built);
  return built;
}

/**
 * Everything under the canvas, caught. Without this a rejected canvas chunk
 * reaches app/error.tsx and takes the WHOLE map page with it: no venue list, no
 * selected pub's sheet, no Pint Drop composer. Reporting up lets the shell fall
 * back to its own venue view (lib/mapCanvasAvailability.ts) instead. It renders
 * nothing itself; the shell decides what goes in the canvas's place.
 */
class MapCanvasBoundary extends Component<
  { children: ReactNode; onFailed: () => void; slotState: string },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFailed();
  }

  render() {
    // One render behind the shell: this boundary reports the failure, and the
    // shell's next render puts the venue view in the slot. Stamp the slot in
    // the meantime so a browser test never reads that gap as an answer.
    return this.state.failed ? (
      <div className="mapCanvasWrap" data-map-canvas="failing" aria-hidden="true" />
    ) : (
      this.props.children
    );
  }
}

type CanvasProps = ComponentProps<typeof import("@/components/PubMapCanvas").default>;

type MapControls = Pick<CanvasProps,
  "route" | "walkRouting" | "walk" | "walkPanelOpen" | "selectedRouteStopId" | "routeRequestToken" |
  "routePending" | "nearbyPubsPending" | "crewPals" | "palNextStop" | "onVenueClick" | "onUkBasePubClick" |
  "onUkBaseRestoreFailed" | "onRouteStopClick" | "onVenuePrefetch" | "whatsOnByVenue" |
  "onLandmarkSelect" | "searchFitToken" | "searchRecoveryToken" | "queryVenues" | "searchMatchIds" |
  "tonightOpportunities" | "tonightOverlayVisible" | "onTonightOpportunityClick" |
  "londonRestaurants" | "layersReaderKey" | "layersReaderPriceFilter" | "onListOpenChange" |
  "listCount" | "onUserCameraMove"
>;

type MapAppView = {
  selectedBasePub: UkBasePub | null;
  localBeerPrices?: ReadonlyMap<string, number>;
  euroBudget: EuroBudget | null;
  className: string;
  walkOpen: boolean;
  navigation: ReactNode;
  list: ReactNode;
  notice: ReactNode;
  mapLayers: ReactNode;
  overlays: ReactNode;
  panels: ReactNode;
  controls: MapControls;
};

function hasNoPintPrices({ viewport, session, filters, pins }: LiveMapModel, app: MapAppView) {
  if (viewport.mapLoadingActive || viewport.viewShardsLanding || session.venueIndexFailed || pins.ukBaseStatus !== "ready") return false;
  if (filters.mapDrinkLensCategory || app.localBeerPrices || pins.mapVenueListInput[0].length) return false;
  return pins.renderedBasePubs.length > 0 && !pins.renderedBasePubs.some(pub => basePubPint(pub) || pub.mapEstimateLabel);
}

export function LiveMapFrame({ model, app }: { model: LiveMapModel; app: MapAppView }) {
  const { cityId } = model;
  const shownPlace = useShownPlace();
  const {
    city, ukNationalBrowse, handleCameraResetChange, arrivalSearch, mobileViewport,
    openingLocationCancelledBeforeResolution, mapDisplayName, seed, cameraOwnership,
    shouldResolveOpeningLocation, openingLocationPromptActive, ukBaseRestore, loaded, cityLandmarks,
    cityStoryBands, venueDataReady, venueIndexFailed, reloadVenueIndex, setLiveMap, setMapSoftRetryActive,
    setMapCanvasErrored, mapCanvasAttempt, mapResumeUpdating, mapResumeViewport, openingViewport,
    locationFirstMapView, mapCameraTouched, openingLocationFocus, selectedVenueId,
    selectedVenueRequestToken, closeVenueRequestToken,
  } = model.session;
  const {
    filters, savedOnly, savedIds, spoonsValueLane, experienceLens, mapViewport, setMapViewport, areaFocus, setAreaFocus, poiHidden,
    setPoiHidden, nearbyRequestToken, activeBandId, setActiveBandId, pinFavoritePint: favoritePint, nearbyLoading,
    userLocation, readerPosition, mapListOpen, setBasemapProvider, handleRenderedMapStateChange,
    loadNoAlcoholPriceIndex, loadDrinkCategoryIndex, mapDrinkLensCategory, coffeePilotLensOn, coffeePilot,
    retryListedPrices, namedServingBudget, listedStatus, drinkIndexStatus,
  } = model.filters;
  const {
    initialShardReady, recoveryView, handleMapCanvasReady, mapLoadingProgress, mapCanvasAvailabilityState,
    secondaryStreamsHeld, viewShardsLanding, handleMapCanvasConstructed, handleMapCanvasModuleFailed,
    retryMapCanvas, handleMapBoundsChange, handleVisibleVenueIdsChange, mapLoadingActive,
  } = model.viewport;
  const {
    venueSignals, provisionalVenueIds, effectiveMapFilters, kindVisibleMapVenues, priceBanded,
    canvasVenues, baseKindFilter, nearbyMapResultForView, pinPriceStandings, activeLensPrices, activeLensNoun, mapVenueListInput, setExplorePin,
    renderedBasePubs, setRenderedBasePubs, setUkBaseStatus, setResidentUkBasePubs,
  } = model.pins;

  const baseSuspended = priceBanded.narrowed || mapFiltersSuspendUkBasePubs(effectiveMapFilters);
  const maxBasePrice = experienceLens === "all" && !mapDrinkLensCategory ? pintBudgetForControls(effectiveMapFilters, "base") : null;
  const selected = app.selectedBasePub;
  const sharedWalk = model.session.arrival.limitedCoverage && hasNationalWalk(new URLSearchParams(arrivalSearch));
  const firstStop = sharedWalk ? app.controls.route[0] : undefined;
  const uk = (ukNationalBrowse || model.session.ukPlaceArrival || selected || sharedWalk) && app.controls.onUkBasePubClick ? {
    local: !!selected || (sharedWalk ? !!firstStop : recoveryView.zoom >= PIN_MIN_ZOOM),
    enabled: !baseSuspended && !spoonsValueLane && !favoritePint && !namedServingBudget && experienceLens === "all"
      && !activeLensPrices && !mapFiltersNeedVenueFacts(filters),
    savedIds: savedOnly ? savedIds : null,
    pubs: renderedBasePubs,
    maxPrice: maxBasePrice,
    hides: app.euroBudget?.maxCents != null ? (pub: UkBasePub) => !app.localBeerPrices?.has(pub.id) : baseKindFilter?.hides,
    onSelect: app.controls.onUkBasePubClick,
  } : undefined;

  /* Hold the pitched-London loading chrome until the canvas announces painted,
     tappable pins. A canvas error lifts it immediately so the fallback card is
     never hidden behind it. */
  function renderMapLoadingChrome() {
    return (
      <>
        {mapLoadingActive ? (
          <MapLoadingFrame
            mapDisplayName={mapDisplayName}
            progress={mapLoadingProgress}
            openingLocationPromptActive={openingLocationPromptActive}
          />
        ) : null}
        {mapResumeUpdating ? (
          <span className="mapResumeUpdating" role="status" aria-live="polite">
            Updating map
          </span>
        ) : null}
      </>
    );
  }
  function renderMapCanvas() {
    const slotState = mapCanvasSlotState(mapCanvasAvailabilityState);
    if (mapCanvasAvailabilityState.status === "unavailable") {
      const reason = mapCanvasAvailabilityState.reason;
      return (
        <div
          className="mapCanvasWrap"
          data-map-canvas={slotState}
          data-venue-count={canvasVenues.length}
          data-venue-index={loaded ? "loaded" : venueIndexFailed ? "failed" : "loading"}
        >
          <MapFallbackCard
            key={`map-canvas-unavailable-${mapCanvasAttempt}`}
            heading={mapCanvasUnavailableHeading(reason)}
            message={mapCanvasUnavailableLine(reason)}
            venues={selectMapFallbackPubs(canvasVenues, MAP_SHELL_FALLBACK_VENUE_COUNT)}
            onSelectVenue={app.controls.onVenueClick}
            retryLabel={MAP_CANVAS_RETRY_LABEL}
            onRetry={retryMapCanvas}
          />
          <LiveShareStopGate />
        </div>
      );
    }
    const PubMapCanvas = pubMapCanvasForAttempt(mapCanvasAttempt);
    return (
      <MapCanvasBoundary
        key={`map-canvas-${mapCanvasAttempt}`}
        onFailed={handleMapCanvasModuleFailed}
        slotState={slotState}
      >
      <PubMapCanvas
        {...app.controls}
        onUserCameraMove={() => { setAreaFocus(null); app.controls.onUserCameraMove?.(); }}
        venues={canvasVenues}
        filteredVenueCount={canvasVenues.length}
        venueDataReady={venueDataReady}
        nationalBrowse={ukNationalBrowse}
        selectedVenueId={selectedVenueId}
        selectedVenueRequestToken={selectedVenueRequestToken}
        closeVenueRequestToken={closeVenueRequestToken}
        onUkBasePubsChange={setRenderedBasePubs}
        onUkBaseStatusChange={setUkBaseStatus}
        onUkBaseResidentPubsChange={setResidentUkBasePubs}
        onVisibleVenueIdsChange={handleVisibleVenueIdsChange}
        onRenderedStateChange={handleRenderedMapStateChange}
        venueListOpen={mapListOpen}
        ukBaseRestore={ukBaseRestore}
        venueSignals={venueSignals}
        favoritePint={favoritePint}
        drinkCategory={experienceLens === "all" ? filters.drinkCategory || null : null}
        provisionalVenueIds={provisionalVenueIds}
        lensPrices={activeLensPrices}
        priceStandings={pinPriceStandings}
        ukBaseSuspended={baseSuspended}
        ukBasePrices={{ maxListedPrice: app.localBeerPrices ? null : maxBasePrice, beerPrices: app.localBeerPrices, onlyMatches: app.euroBudget?.maxCents != null }}
        ukBaseKindFilter={baseKindFilter}
        spoonsValue={spoonsValueLane}
        lensNoun={activeLensNoun?.toLowerCase() ?? null}
        lensIndexStatus={drinkIndexStatus}
        activeBandId={activeBandId}
        onBandChange={setActiveBandId}
        initialLandmarkId={seed.landmarkId}
        onMapReady={handleMapCanvasReady}
        onBasemapProviderChange={setBasemapProvider}
        onMapConstructed={handleMapCanvasConstructed}
        onMapErrored={setMapCanvasErrored}
        mapView={openingViewport
          ? withCityCameraAttitude(openingViewport, city.mapView)
          : locationFirstMapView}
        resumeViewport={mapResumeViewport}
        maxBounds={UK_BOUNDS}
        queryArrival={shouldFitQueryVenuesOnArrival(arrivalSearch) ? arrivalSearch : ""}
        userLocation={userLocation}
        nearbyRequestToken={nearbyRequestToken}
        nearbyAnsweredLocation={nearbyMapResultForView?.location}
        nearMePending={nearbyLoading}
        readerPosition={readerPosition}
        poisPath={city.poisPath}
        secondaryStreamsHeld={secondaryStreamsHeld}
        transitLinesPath={city.transitLinesPath}
        cityLandmarks={cityLandmarks}
        cityStoryBands={cityStoryBands}
        cityId={cityId}
        coffeePilotCafes={coffeePilotLensOn ? coffeePilot.cafes : NO_COFFEE_PILOT_CAFES}
        poiHidden={poiHidden}
        onPoiHiddenChange={setPoiHidden}
        hideLayersControl={mobileViewport}
        showConditions={londonWeatherCovers(mapViewport.center[1], mapViewport.center[0])}
        onCameraResetChange={handleCameraResetChange}
        venueDataFailed={venueIndexFailed}
        onReloadVenueData={reloadVenueIndex}
        listOpen={mapListOpen}
        onSoftRetryChange={setMapSoftRetryActive}
        focusPoint={areaFocus ?? openingLocationFocus}
        openingCameraSettled={openingCameraSettled({
          resolving: shouldResolveOpeningLocation,
          cancelled: openingLocationCancelledBeforeResolution,
          touched: mapCameraTouched,
          focus: openingLocationFocus,
        })}
        onViewportChange={(viewport, gesture) => {
          model.session.historyCamera.settled(viewport, gesture);
          cameraOwnership.settle(viewport);
          setMapViewport(viewport);
        }}
        onReaderTouchedMap={() => {
          dismissMapFirstVisitArrivalOnMapUse();
          setExplorePin(undefined);
        }}
        onBoundsChange={handleMapBoundsChange}
        onMapInstance={setLiveMap}
      />
      {app.mapLayers}
      </MapCanvasBoundary>
    );
  }

  return (
    <MapDeals
      map={model.session.liveMap}
      mapFailure={model.viewport.mapCanvasUnavailable ? { retry: retryMapCanvas }
        : model.session.mapCanvasErrored ? { retry: null } : null}
      london={cityId === "london" && !ukNationalBrowse}
      search={arrivalSearch}
    >
    <BudgetContext value={mapBudget(renderedBasePubs, model.session.ukPlaceArrival?.currency)}>
    <UnpricedView value={hasNoPintPrices(model, app)}>
    <EuroBudgetContext value={app.euroBudget}>
    <main id="main" className={app.className}>
      {app.navigation}
      {app.list}
      <section className="mapStage" data-curated-walk-open={app.walkOpen} aria-label={`Interactive pub map of ${shownPlace?.name ?? mapDisplayName}`}>
        {app.notice}
        <MapRecoveryProvider value={{
          uk, venues: kindVisibleMapVenues, input: mapVenueListInput,
          center: selected ? [selected.lng, selected.lat] : firstStop ? [firstStop.longitude, firstStop.latitude] : recoveryView.center,
          centerLabel: selected ? "the selected pub" : firstStop ? "the first stop" : recoveryView.centerLabel,
          ready: venueDataReady, initialShardReady, nearbyLoading, openingLocationPromptActive, pending: viewShardsLanding, failed: venueIndexFailed, onSelect: app.controls.onVenueClick, onRetry: retryMapRecoveryPrices({ venueFailed: venueIndexFailed, namedServing: namedServingBudget, listedFailed: listedStatus === "degraded", category: mapDrinkLensCategory, noAlcohol: experienceLens === "no-alcohol", reloadVenues: reloadVenueIndex, retryListed: retryListedPrices, loadCategory: loadDrinkCategoryIndex, loadNoAlcohol: loadNoAlcoholPriceIndex }), onRetryMap: retryMapCanvas }}>
          {renderMapLoadingChrome()}{renderMapCanvas()}
          {app.overlays}
        </MapRecoveryProvider>
      </section>
      {app.panels}
    </main>
    </EuroBudgetContext>
    </UnpricedView>
    </BudgetContext>
    </MapDeals>
  );
}
