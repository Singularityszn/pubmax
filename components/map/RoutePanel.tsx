"use client";

import dynamic from "next/dynamic";
import { useMemo, useState } from "react";

import { knownBasePints, pintsByBasePub, type BasePintReports } from "@/lib/loggedPints";
import { routePintPrice } from "@/components/map/route/nationalRouteVenue";
import { poundFigureFor } from "@/lib/formatGbp";
import type { UkBasePubListRow } from "@/lib/mapVenueList";
import { Button } from "@/components/ui/button";
import { routePriceTotals } from "@/lib/planRouteView";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Filters, Venue } from "@/lib/venues";
import { LONDON_POIS_PATH } from "@/lib/pois";
import {
  buildRouteLegs,
  type RoutePace,
} from "@/lib/routeLegs";
import { upgradeRouteSummary } from "@/lib/planRouteTotalsClient";
import type { WalkLegDistance } from "@/lib/walkRoute";
import type { CrawlJourneyLegSummary } from "@/components/map/useCrawlJourneys";
import { styleLabels, type CrawlMode } from "@/components/map/ControlRail";
import SaveCrawlStory from "@/components/crawl/SaveCrawlStory";
import { selectedCrawlPriceEvidence } from "@/lib/crawlPriceEvidence";
import {
  altStyleStopNoun,
  type AltCrawlStyle,
} from "@/lib/crawlUrl";
import { buildCrawlIcs, icsFilename } from "@/lib/icsExport";
import type { CityId } from "@/lib/cities";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { cityAwareMapPath, crawlShareMapHref, type CuratedCrawl } from "@/lib/curatedCrawls";
import { downloadIcs } from "@/lib/routePanelIcs";
import { mapPlanDrinkPresentation, mapPlanDrinkPricePence, type MapPlanDrinkSelection } from "@/lib/mapPlanDrinkPresentation";
import { drinkLensCoverageNote, type CategoryPriceIndexStatus, type MapLensPrice } from "@/lib/mapExperienceLens";
import MapPlanHandoff from "@/components/map/route/MapPlanHandoff";
import RouteHeader from "@/components/map/route/RouteHeader";
import RouteMetrics from "@/components/map/route/RouteMetrics";
import RouteActions from "@/components/map/route/RouteActions";
import RouteList from "@/components/map/route/RouteList";
import type { PlanColumnHost } from "@/components/map/route/PlanColumn";
import CrawlProgressSection from "@/components/map/route/CrawlProgressSection";
import VenuePicker from "@/components/map/route/VenuePicker";
import { useRoutePois } from "@/components/map/route/useRoutePois";
import { useCrawlProgress } from "@/components/map/route/useCrawlProgress";
import "@/components/map/routePanel.css";

const PlanColumn = dynamic(() => import("@/components/map/route/PlanColumn"), {
  ssr: false,
  loading: () => <aside className="routePanel"><p className="description muted" role="status">Opening your plan…</p></aside>,
});

type RoutePanelProps = {
  mode: CrawlMode;
  crawlStyle: Filters["crawlStyle"];
  // Alt crawl style (issue #31): the "kind of night" label. Shapes copy + the
  // .ics export noun; independent of the scoring crawlStyle above.
  altStyle: AltCrawlStyle;
  onAltStyleChange: (style: AltCrawlStyle) => void;
  route: Venue[];
  drinkSelection?: MapPlanDrinkSelection;
  explicitBeer?: boolean;
  /** The drink a map view is holding down, which the route still plans with. */
  heldDrinkSelection?: MapPlanDrinkSelection | null;
  searchQuery?: string;
  drinkPrices?: ReadonlyMap<string, MapLensPrice> | null;
  drinkPriceStatus?: CategoryPriceIndexStatus;
  onRetryBeerPrices?: () => void;
  filteredVenues: Venue[];
  loggedPints?: BasePintReports;
  nationalRows?: readonly UkBasePubListRow[];
  builtIds: string[];
  activeVenueId: string | undefined;
  venueSignals: ReadonlyMap<string, VenueSignal>;
  crawlBlurb?: string;
  crawlName?: string;
  crawlId?: string;
  curatedCrawls: readonly CuratedCrawl[];
  routeMapped: boolean;
  walkingLegs?: readonly WalkLegDistance[];
  /**
   * Print the stops straight under the head, ahead of the metrics and the
   * actions. The phone planner sets this while a crawl is being BUILT, so the
   * pub the reader just picked is named on the sheet's first screen rather
   * than under a form and three metric cards (verify-preview-4, J04).
   */
  stopsFirst?: boolean;
  /** The wide screen's "Your plan", which stands in the list column. */
  column?: PlanColumnHost;
  originDistanceKm?: number | null;
  onMapRoute: () => void;
  onHideRoute: () => void;
  onCheckLastTrain?: () => void;
  onSelectVenue: (id: string) => void;
  onToggleStop: (id: string) => void;
  onReverseRoute?: () => void;
  children?: React.ReactNode;
  /** City display name for map-route chrome (defaults to London). */
  cityDisplayName?: string | null;
  /** Active map city — drives share / log deep-links off London. */
  cityId?: CityId;
  /** Optional POI path; null skips London POI fetch for non-London cities. */
  poisPath?: string | null;
  /** Fires when Plan-drawer RoundStarter mints a Round (stay-on-map). */
  onRoundStarted?: (code: string) => void;
  /** London-only CityMCP TfL legs keyed by destination stop index. */
  journeyByToIndex?: Map<number, CrawlJourneyLegSummary>;
  journeyLoading?: boolean;
  journeyTotalMinutes?: number | null;
};

function routePricing(
  route: readonly Venue[],
  venueSignals: RoutePanelProps["venueSignals"],
  drinkSelection: MapPlanDrinkSelection | undefined,
  drinkPrices: RoutePanelProps["drinkPrices"],
  drinkPriceStatus: CategoryPriceIndexStatus,
  loggedPints: BasePintReports,
) {
  const drinkPresentation = mapPlanDrinkPresentation(drinkSelection);
  const pintPrice = (venue: Venue) => routePintPrice(venue, venueSignals.get(venue.id), loggedPints);
  const stopPrices = route.map((venue) => {
    if (drinkPresentation) return mapPlanDrinkPricePence(drinkPresentation, venue.id, drinkPrices);
    const pint = pintPrice(venue);
    return pint === null ? null : Math.round(pint * 100);
  });
  const { subtotalPence, pricedStops, currency } = routePriceTotals(stopPrices, route.map(({ id }) => ({ venueId: id })));
  const summaryTotal = subtotalPence === null ? null : subtotalPence / 100;
  const drinkCoverageNote = drinkPresentation && drinkPresentation.category !== "other" && !drinkPresentation.refined
    ? drinkLensCoverageNote(drinkPresentation.priceNoun, drinkPriceStatus)
    : null;
  return { drinkPresentation, pintPrice, stopPrices, summaryTotal, pricedStops, currency, drinkCoverageNote };
}

export default function RoutePanel({
  mode,
  crawlStyle,
  altStyle,
  onAltStyleChange,
  route,
  drinkSelection,
  explicitBeer,
  heldDrinkSelection,
  searchQuery,
  drinkPrices,
  drinkPriceStatus = "idle",
  onRetryBeerPrices,
  filteredVenues,
  nationalRows,
  loggedPints,
  builtIds,
  activeVenueId,
  venueSignals,
  crawlBlurb,
  crawlName,
  crawlId,
  curatedCrawls,
  routeMapped,
  walkingLegs,
  stopsFirst = false,
  column,
  originDistanceKm,
  onMapRoute,
  onHideRoute,
  onCheckLastTrain,
  onSelectVenue,
  onToggleStop,
  onReverseRoute,
  children,
  cityDisplayName = "London",
  cityId = DEFAULT_CITY_ID,
  poisPath = LONDON_POIS_PATH,
  onRoundStarted,
  journeyByToIndex,
  journeyLoading = false,
  journeyTotalMinutes = null,
}: RoutePanelProps) {
  const incomplete = mode === "build" && builtIds.length > route.length;
  const { drinkPresentation, pintPrice, stopPrices, summaryTotal, pricedStops, currency, drinkCoverageNote } =
    routePricing(route, venueSignals, drinkSelection, drinkPrices, drinkPriceStatus, loggedPints ?? pintsByBasePub([], knownBasePints(venueSignals)));
  const routeWaterCount = route.filter((venue) => venue.curation.nearWater).length;
  const routeHeritageCount = route.filter((venue) => venue.hasStory).length;
  const routeWriterCount = route.filter((venue) => venue.curation.writerPick).length;

  const [pace, setPace] = useState<RoutePace>("walk");
  const paceLabel = pace === "run" ? "Running" : "Walking";
  const legSummary = useMemo(() => {
    if (incomplete) return buildRouteLegs([], pace);
    const straight = buildRouteLegs(route, pace);
    return walkingLegs ? upgradeRouteSummary(straight, walkingLegs) : straight;
  }, [incomplete, route, pace, walkingLegs]);

  // "On the way" POI threading (story 26): garden/market/historic/viewpoint
  // POIs within ~250m of a leg. Loaded independently of the map canvas — a
  // second, cheap client fetch of the same bundled dataset — so RoutePanel
  // doesn't need PubMapCanvas's internal POI state lifted out.
  const onTheWayByLeg = useRoutePois(legSummary, poisPath);

  // Alt-style copy: a "coffee stop" / "food stop" / "mocktail stop" instead of
  // the default "pint stop". A single source (lib/crawlUrl) keeps label + noun
  // in sync with the URL round-trip.
  const stopNoun = drinkPresentation?.stopNoun ?? altStyleStopNoun[altStyle];
  const crawlTitle = drinkPresentation
    ? crawlName || `${drinkPresentation.label} plan`
    : mode === "build" ? crawlName || "My hand-built crawl" : `${styleLabels[crawlStyle]} crawl`;

  // Loop 2 crawl-completion stickiness — localStorage only. Key off crawlId when
  // present, else a stable title slug so hand-built routes still track.
  const progressKey = (crawlId || crawlTitle).trim();
  const placeStoryBandId = crawlId
    ? curatedCrawls.find((crawl) => crawl.id === crawlId)?.placeStoryBandId
    : undefined;
  const {
    crawlProgress,
    showCelebration,
    setShowCelebration,
    crawlDone,
    handleStartCrawl,
    handleMarkComplete,
  } = useCrawlProgress(progressKey, incomplete ? [] : route, placeStoryBandId);

  function routeLinks() {
    const lastStopId = route.length > 0 ? route[route.length - 1]!.id : "";
    const dropHrefCity =
      cityIdFromVenueId(lastStopId) ?? cityId;
    const dropHref = lastStopId
      ? cityAwareMapPath(
          dropHrefCity,
          new URLSearchParams({ log: "1", sel: lastStopId }),
        )
      : cityAwareMapPath(cityId, new URLSearchParams({ log: "1" }));
    const walkIds = mode === "build" && builtIds.length >= 2 ? builtIds : undefined;
    const shareDrink = walkIds && explicitBeer && !drinkPresentation
      ? { drinkCategory: "beer", drinkBrand: "", drinkSubtype: "", requireCocktails: drinkSelection?.requireCocktails }
      : drinkSelection;
    const shareMapHref = crawlShareMapHref({
      venueIds: walkIds ?? route.map((v) => v.id),
      placeStoryBandId,
      crawlId,
      cityId,
      crawls: curatedCrawls,
      drinkSelection: shareDrink,
      altStyle,
    });

    const linkDrinkSelection = walkIds ? shareDrink : drinkPresentation ? heldDrinkSelection : null;
    return { dropHref, shareMapHref, walkIds, linkDrinkSelection };
  }

  const { dropHref, shareMapHref, walkIds, linkDrinkSelection } = routeLinks();

  function addToCalendar() {
    const crawl = {
      id: crawlId || crawlTitle,
      title: crawlTitle,
      blurb: crawlBlurb,
      stopNoun,
      stops: route.map((venue) => ({ name: venue.name, address: venue.address })),
    };
    downloadIcs(icsFilename(crawl), buildCrawlIcs(crawl));
  }

  const stopsList = (
    <RouteList
      route={route}
      requestedIds={incomplete ? builtIds : undefined}
      onRemoveStop={onToggleStop}
      drinkPresentation={drinkPresentation}
      drinkPrices={drinkPrices}
      drinkPriceStatus={drinkPriceStatus}
      activeVenueId={activeVenueId}
      stopPrices={stopPrices}
      legSummary={legSummary}
      onTheWayByLeg={onTheWayByLeg}
      journeyByToIndex={journeyByToIndex}
      onSelectVenue={onSelectVenue}
    />
  );

  const priceNote = drinkPresentation?.beerId && drinkPriceStatus === "degraded" && onRetryBeerPrices
    ? <Button type="button" variant="secondary" onClick={onRetryBeerPrices}>Retry {drinkPresentation.label} prices</Button>
    : drinkCoverageNote;

  const header = (
    <RouteHeader
      mode={mode}
      crawlStyle={crawlStyle}
      crawlName={crawlName}
      crawlBlurb={crawlBlurb}
      altStyle={altStyle}
      onAltStyleChange={onAltStyleChange}
      drinkLabel={drinkPresentation?.label}
      linkDrinkSelection={linkDrinkSelection}
      builtIds={walkIds}
      searchQuery={searchQuery}
      untitled={column !== undefined}
    />
  );
  const tools = (
    <>
      {!incomplete ? <RouteActions
        mode={mode}
        route={route}
        legSummary={legSummary}
        pace={pace}
        setPace={setPace}
        routeMapped={routeMapped}
        cityDisplayName={cityDisplayName}
        originDistanceKm={originDistanceKm}
        onMapRoute={onMapRoute}
        onHideRoute={onHideRoute}
        onReverseRoute={onReverseRoute}
        onCheckLastTrain={onCheckLastTrain}
        crawlTitle={crawlTitle}
        onRoundStarted={onRoundStarted}
        addToCalendar={addToCalendar}
      /> : null}

      {!incomplete && route.length >= 2 ? (
        <CrawlProgressSection
          crawlProgress={crawlProgress}
          crawlDone={crawlDone}
          showCelebration={showCelebration}
          setShowCelebration={setShowCelebration}
          handleStartCrawl={handleStartCrawl}
          handleMarkComplete={handleMarkComplete}
          paceLabel={paceLabel}
          placeStoryBandId={placeStoryBandId}
          dropHref={dropHref}
          shareMapHref={shareMapHref}
        />
      ) : null}

      {!incomplete && route.length >= 2 && !drinkPresentation ? (
        <SaveCrawlStory
          stops={route.map((venue, index) => {
            const pence = stopPrices[index];
            const priceGbp = poundFigureFor(venue.id, pence == null ? null : pence / 100);
            return {
              venueId: venue.id,
              name: venue.name,
              priceGbp,
              priceEvidence: selectedCrawlPriceEvidence(venue, priceGbp, venueSignals.get(venue.id)),
            };
          })}
          defaultTitle={crawlTitle}
        />
      ) : null}
    </>
  );

  if (column) {
    return (
      <PlanColumn
        host={column}
        route={route}
        builtIds={builtIds}
        crawlName={crawlName}
        crawlBlurb={crawlBlurb}
        priceNote={priceNote}
        stopPrices={stopPrices}
        drinkPresentation={drinkPresentation}
        drinkPrices={drinkPrices}
        drinkPriceStatus={drinkPriceStatus}
        legSummary={legSummary}
        journeyByToIndex={journeyByToIndex}
        onSelectVenue={onSelectVenue}
        onRemoveStop={onToggleStop}
      >
        {header}
        {tools}
      </PlanColumn>
    );
  }

  return (
    <aside className="routePanel">
      {header}

      {priceNote ? <p className="description muted" role="status">{priceNote}</p> : null}

      {stopsFirst && builtIds.length ? (
        <MapPlanHandoff route={route} builtIds={builtIds} cityId={cityId} drink={drinkPresentation} />
      ) : null}

      {stopsFirst ? stopsList : null}

      <RouteMetrics
        summaryTotal={summaryTotal}
        currency={currency}
        legSummary={legSummary}
        pace={pace}
        journeyTotalMinutes={incomplete ? null : journeyTotalMinutes}
        journeyLoading={!incomplete && journeyLoading}
        incomplete={incomplete}
        routeLength={incomplete ? builtIds.length : route.length}
        pricedStopCount={pricedStops}
        stopNoun={stopNoun}
        routeHeritageCount={routeHeritageCount}
        routeWaterCount={routeWaterCount}
        routeWriterCount={routeWriterCount}
      />

      {tools}

      {stopsFirst ? null : stopsList}

      {mode === "build" ? (
        <VenuePicker
          emptyState={children}
          filteredVenues={filteredVenues}
          searchQuery={searchQuery}
          nationalRows={nationalRows}
          pintPrice={pintPrice}
          drinkPresentation={drinkPresentation}
          drinkPrices={drinkPrices}
          drinkPriceStatus={drinkPriceStatus}
          builtIds={builtIds}
          route={route}
          onToggleStop={onToggleStop}
        />
      ) : children}
    </aside>
  );
}
