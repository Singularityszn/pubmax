"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";

import { isLatestCameraRequest, nextCameraRequestToken } from "@/lib/cameraIntent";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import type { CrawlMode } from "@/components/map/ControlRail";
import type { ClosedStops } from "@/components/map/MapNotices";
import { ownsCrawlUrlEntry } from "@/components/map/useCrawlUrl";
import { readMapSurfaceHistory } from "@/lib/mapSurfaceHistory";
import type { AltCrawlStyle, UnpricedPlan } from "@/lib/crawlUrl";
import { buildMapSeed } from "@/lib/pubMap";
import { DEFAULT_DRINK_LANE } from "@/lib/drinkLanes";
import { isPintLogRequest } from "@/lib/mapUrlIntent";
import { mapSeedNeedsCuratedCrawlLookup } from "@/lib/mapSeedCrawlPolicy";
import { buildRouteLegs, type TimedStop } from "@/lib/routeLegs";
import { legKey, plannedLegMinutes, type MeasuredLegMinutes, type TimedPlanStop } from "@/lib/planRouteView";
import { upgradeRouteSummary } from "@/lib/planRouteTotalsClient";
import { encodeStops, reachesEveryStop, WALK_ROUTE_MISSING, WALK_ROUTE_PART_MISSING } from "@/lib/walkRoute";
import { useWalkRoute } from "./useWalkRoute";
import type { NightAreaSlug } from "@/lib/nightAreas";
import { isPubVenue } from "@/lib/venueKindFilters";
import type { Filters, Venue } from "@/lib/venues";
import type { CuratedCrawl } from "@/lib/curatedCrawls";
import { curatedWalkKm, curatedWalkMinutes, type MapRouteStop } from "@/lib/curatedWalk";

const NO_PLANNED_LEGS: MeasuredLegMinutes = new Map();

type InitialPlanState = {
  mode: CrawlMode;
  builtIds: string[];
  routeMapped: boolean;
  planningOpen: boolean;
  nightArea: NightAreaSlug | null;
  crawlId?: string;
  altStyle?: AltCrawlStyle;
  unpricedPlan?: UnpricedPlan;
  closedStops?: string[];
};

type PlanRequest = Pick<InitialPlanState, "mode" | "builtIds" | "routeMapped" | "unpricedPlan">;

export function canonicalMapStops(ids: readonly string[]): string[] {
  return [...new Set(ids.map(canonicalBundledVenueId))];
}

function linkedClosures({ closedStops, builtIds }: Pick<InitialPlanState, "closedStops" | "builtIds">): ClosedStops | null {
  return closedStops ? { ids: closedStops, crawlClosed: builtIds.length === 0 } : null;
}

/** The ordered walk a map seed asks to draw, or "" when it asks for none. */
function requestedWalk({ mode, builtIds, routeMapped, crawlId }: PlanRequest & { crawlId?: string }): string {
  if (mode !== "build") return "";
  if (crawlId) return `crawl:${crawlId}`;
  return routeMapped ? builtIds.join(",") : "";
}

/** How many walking-route links a mounted map adopted, and the pub the last one named. */
export type WalkRequest = { count: number; selectedVenueId: string; search?: string };

/** Owns mobile planning activation state so PubMap does not coordinate it piecemeal. */
export function useMapPlanCoordinator(
  initial: InitialPlanState,
  search = "",
  adoptDrink?: (filters: Filters, style: ReturnType<typeof buildMapSeed>["altStyle"]) => void,
) {
  const [{ mode, builtIds, routeMapped, unpricedPlan }, setPlan] = useState<PlanRequest>(() => ({
    mode: initial.mode,
    builtIds: canonicalMapStops(initial.builtIds),
    routeMapped: initial.routeMapped,
    unpricedPlan: initial.unpricedPlan,
  }));
  const setMode = useCallback((value: SetStateAction<CrawlMode>) => {
    setPlan((current) => ({ ...current, mode: typeof value === "function" ? value(current.mode) : value }));
  }, []);
  const setBuiltIds = useCallback((value: SetStateAction<string[]>) => {
    setPlan((current) => {
      const builtIds = canonicalMapStops(typeof value === "function" ? value(current.builtIds) : value);
      return { ...current, builtIds, unpricedPlan: typeof value === "function" && builtIds.length > 0 && current.unpricedPlan };
    });
  }, []);
  const [altStyle, setAltStyle] = useState<AltCrawlStyle>(initial.altStyle ?? "pint");
  const selectMapDrink = useCallback((category?: string) => {
    setAltStyle((style) => {
      if (style === "coffee" && category !== "coffee") return "pint";
      if (style === "mocktail" && category !== "alcohol-free") return "pint";
      return style;
    });
    setPlan((current) => current.unpricedPlan ? { ...current, unpricedPlan: false } : current);
  }, []);
  // The plan half of a pint request (useMapLogRequest owns the filter half). The stops stay.
  const pintRequested = isPintLogRequest(search);
  const [pintAnswered, setPintAnswered] = useState(pintRequested);
  if (pintAnswered !== pintRequested) {
    setPintAnswered(pintRequested);
    if (pintRequested) selectMapDrink(DEFAULT_DRINK_LANE);
  }
  const setRouteMapped = useCallback((value: SetStateAction<boolean>) => {
    setPlan((current) => ({ ...current, routeMapped: typeof value === "function" ? value(current.routeMapped) : value }));
  }, []);
  const [routeRequestToken, setRouteRequestToken] = useState(0);
  const mapRoute = useCallback((requestToken = nextCameraRequestToken()) => {
    if (!isLatestCameraRequest(requestToken)) return;
    setRouteMapped(true);
    setRouteRequestToken(requestToken);
  }, [setRouteMapped]);
  const hideRoute = useCallback(() => {
    setRouteMapped(false);
    setRouteRequestToken(nextCameraRequestToken());
  }, [setRouteMapped]);
  const [planningOpen, setPlanningOpen] = useState(initial.planningOpen);
  const [plannedLegs, setPlannedLegs] = useState<MeasuredLegMinutes>(NO_PLANNED_LEGS);
  const [plannedNightArea, setPlannedNightArea] = useState<NightAreaSlug | null>(initial.nightArea);
  const [closedStops, setClosedStops] = useState(() => linkedClosures(initial));
  const dismissClosedStops = useCallback(() => setClosedStops(null), []);
  const [walkRequest, setWalkRequest] = useState<WalkRequest>({ count: 0, selectedVenueId: "" });

  // A map that stays mounted across client navigation still owes a new
  // walking-route link its walk, so the router's search is read through the
  // same seed a fresh map uses. The decision waits for the commit, after the
  // router has landed the link's entry, and is about that entry alone. A search
  // whose walk is not the walk the live address asks for was handed back late,
  // from an entry the reader has since left, and asks for nothing. A walk the
  // live address does ask for is a new link only on an entry this map's URL
  // sync never wrote; its own writes never overwrite the reader's stops or map
  // a walk they hid.
  const request = useMemo(() => buildMapSeed(search), [search]);
  const requestKey = request.routeMapped || mapSeedNeedsCuratedCrawlLookup(search) ? requestedWalk(request) : "";
  const observedEntry = useRef<{ state: unknown; length: number; search: string } | null>(null);
  useEffect(() => {
    const entry = { state: window.history.state as unknown, length: window.history.length, search: window.location.search };
    const previous = observedEntry.current;
    if (previous && previous.state === entry.state && previous.length === entry.length && previous.search === entry.search) return;
    if (!previous && requestKey === requestedWalk(initial)) {
      observedEntry.current = entry;
      return;
    }
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled
        || new URLSearchParams(search).toString() !== new URLSearchParams(window.location.search).toString()) return;
      observedEntry.current = entry;
      if (ownsCrawlUrlEntry(window.history.state) || readMapSurfaceHistory(window.history.state)) return;
      if (requestKey || request.closedStops) setClosedStops(linkedClosures(request));
      if (!requestKey) return;
      setPlan((current) => ({ ...current, mode: "build", builtIds: canonicalMapStops(request.builtIds), unpricedPlan: request.unpricedPlan }));
      // A plain built Plan opens on the default pint lane, just as it does on a fresh map.
      if (request.mode === "build" && !request.crawlId) adoptDrink?.(request.filters, request.altStyle);
      mapRoute();
      setWalkRequest((current) => ({
        count: current.count + 1,
        selectedVenueId: request.selectedVenueId,
        search,
      }));
    });
    return () => {
      cancelled = true;
    };
  });

  const activateGeneratedPlan = useCallback((nightArea: NightAreaSlug | null, stops: readonly TimedPlanStop[], unpricedPlan: UnpricedPlan = false) => {
    setPlan((current) => ({ ...current, mode: "build", builtIds: canonicalMapStops(stops.map((stop) => stop.venueId)), unpricedPlan }));
    setPlannedLegs(plannedLegMinutes(stops));
    mapRoute();
    setPlannedNightArea(nightArea);
  }, [mapRoute]);

  const releasePlannerMode = useCallback((keepFixedWalk = false) => {
    setPlan((current) => keepFixedWalk !== true && current.builtIds.length === 0 && current.mode === "build"
      ? { ...current, routeMapped: false, mode: "suggest" }
      : current);
  }, []);

  return {
    mode,
    setMode,
    releasePlannerMode,
    builtIds,
    setBuiltIds,
    unpricedPlan: mode === "build" && unpricedPlan,
    altStyle, setAltStyle, selectMapDrink,
    routeMapped,
    setRouteMapped,
    mapRoute,
    hideRoute,
    routeRequestToken,
    planningOpen,
    setPlanningOpen,
    plannedNightArea,
    plannedLegs,
    setPlannedNightArea,
    activateGeneratedPlan,
    walkRequest,
    closedStops,
    dismissClosedStops,
  };
}

/**
 * Owns the curated crawl whose blurb is shown under the route title. A
 * walking-route link the mounted map adopted is no longer that crawl, so the
 * reset happens during the render that sees the adoption, never a commit later.
 */
export function useActiveCuratedCrawl<Crawl>(initial: Crawl | null, walkRequest: WalkRequest) {
  const [activeCrawl, setActiveCrawl] = useState<Crawl | null>(initial);
  const [adoptedWalk, setAdoptedWalk] = useState(walkRequest);
  if (adoptedWalk !== walkRequest) {
    setAdoptedWalk(walkRequest);
    setActiveCrawl(null);
  }
  return [activeCrawl, setActiveCrawl] as const;
}

/** Resolves exactly one route presentation: explicit mapped route first, restored plan second. */
export function useMapPlanPresentation({
  mode,
  builtIds,
  routeMapped,
  suggestedRoute,
  activePlanRoute,
  venueById,
  settledBuiltStopIds,
  activeCrawl,
  plannedLegs = NO_PLANNED_LEGS,
}: {
  mode: CrawlMode;
  builtIds: string[];
  routeMapped: boolean;
  activeCrawl?: CuratedCrawl | null;
  suggestedRoute: Venue[];
  activePlanRoute: Venue[];
  venueById: ReadonlyMap<string, Venue>;
  settledBuiltStopIds?: ReadonlySet<string>;
  /** Minutes a generated plan gave each walk between two pubs. */
  plannedLegs?: MeasuredLegMinutes;
}) {
  // Crawl routes price stops as pints, so a bar/food id that sneaks into
  // builtIds (old URL, stale localStorage) must never resolve into the route.
  const slots = useMemo(() => builtIds.map((id) => {
    const venue = venueById.get(canonicalBundledVenueId(id));
    return venue && isPubVenue(venue) ? venue : undefined;
  }), [builtIds, venueById]);
  const builtRoute = useMemo(() => {
    const stops: (Venue & TimedStop)[] = slots.filter((venue): venue is Venue => !!venue);
    if (plannedLegs.size === 0) return stops;
    return stops.map((venue, index) => {
      const minutes = index > 0 ? plannedLegs.get(legKey(stops[index - 1]!.id, venue.id)) : undefined;
      return minutes === undefined ? venue : { ...venue, walkMinutesFromPrevious: minutes };
    });
  }, [plannedLegs, slots]);
  const route = mode === "suggest" ? suggestedRoute : builtRoute;
  const routePending = routeMapped && mode === "build" && builtIds.length >= 2
    && builtIds.some((id) => !venueById.has(canonicalBundledVenueId(id)) && !settledBuiltStopIds?.has(id));
  const walk = mode === "build" ? activeCrawl?.walk : undefined;
  const routeIncomplete = mode === "build" && !walk && builtIds.length >= 2 && route.length < builtIds.length;
  const mappedWithGaps = routeMapped && routeIncomplete && (routePending || route.length > 0);
  const routeMappedActive = mappedWithGaps || (routeMapped && (walk?.stops ?? route).length > 0);
  const walkForMap = routeMappedActive ? walk : undefined;
  const routeForMap = useMemo<MapRouteStop[]>(() => {
    if (!routeMappedActive) return activePlanRoute;
    if (!routeIncomplete) return walk?.stops ?? route;
    return slots.flatMap((venue, index) => venue ? [{ ...venue, partialRouteNumber: index + 1 }] : []);
  }, [activePlanRoute, route, routeMappedActive, routeIncomplete, slots, walk]);
  const crawlKey = routeIncomplete ? "" : encodeStops(route.map(({ longitude, latitude }) => [longitude, latitude]));
  const planKey = encodeStops(activePlanRoute.map(({ longitude, latitude }) => [longitude, latitude]));
  const crawlRouting = useWalkRoute(crawlKey, routeMappedActive && !walk);
  const planRouting = useWalkRoute(planKey, !routeMappedActive);
  const mapRouting = routeMappedActive ? crawlRouting : planRouting;
  const routeForMapLegs = useMemo(() => {
    if (mappedWithGaps) return buildRouteLegs([], "walk");
    const summary = buildRouteLegs(routeMappedActive ? route : activePlanRoute, "walk");
    if (!walk || !routeMappedActive) return mapRouting?.legs ? upgradeRouteSummary(summary, mapRouting.legs) : summary;
    const totalKm = curatedWalkKm(walk);
    return { ...summary, totalKm, totalMinutes: curatedWalkMinutes(walk) };
  }, [activePlanRoute, route, routeMappedActive, walk, mapRouting, mappedWithGaps]);

  const walkRouteNote = walkForMap || mappedWithGaps || routeForMap.length < 2 ? undefined
    : mapRouting === undefined ? "Finding walking route"
    : mapRouting && reachesEveryStop(mapRouting) ? undefined
    : mapRouting?.legs?.some((leg) => leg.source === "ors") ? WALK_ROUTE_PART_MISSING
    : WALK_ROUTE_MISSING;
  /** The same words once the router has answered and a street path is missing. */
  const walkRouteGap = mapRouting === undefined ? undefined : walkRouteNote;

  return { route, routePending, routeIncomplete, routeMappedActive, routeForMap, routeForMapLegs, walkForMap, mapRouting, walkingLegs: crawlRouting?.legs, walkRouteNote, walkRouteGap };
}
