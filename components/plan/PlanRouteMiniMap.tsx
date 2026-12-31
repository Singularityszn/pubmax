"use client";

import type { Route } from "next";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";

import type { WalkLegDistance, WalkRouteResponse } from "@/lib/walkRoute";

import {
  lineCoordsFromFeatureCollection,
  stopsParam,
  type LngLat,
} from "@/lib/routeMiniMap";
import {
  planCrawlRouteGeoJSON,
  planRouteAreaDescription,
  type PlanCrawlRouteStop,
  type ResolvedPlanCrawlRoute,
} from "@/lib/planCrawlRouteMap";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { fetchUkBasePubById } from "@/lib/ukBasePubById";
import { discardBody } from "@/lib/responseBody";
import { venueAreaLabel } from "@/lib/venueDisplay";
import { probeWebGl2 } from "@/components/map/canvas/webgl";
import { loadPlanRouteMapCanvas } from "@/components/plan/loadPlanRouteMapCanvas";
import CrawlPresentationBoundary from "@/components/wild/CrawlPresentationBoundary";

const loadingCanvasClass = "planRouteMiniMap__canvas planRouteMiniMap__canvas--loading";

const PlanCrawlRouteMapCanvas = dynamic(
  loadPlanRouteMapCanvas,
  {
    ssr: false,
    loading: () => <div className={loadingCanvasClass} aria-hidden="true" />,
  },
);

type RouteSource = "ors" | "straight";
const NOTHING_SEALED: readonly string[] = [];

async function fetchStopCoords(
  stops: PlanCrawlRouteStop[],
  signal: AbortSignal,
): Promise<ResolvedPlanCrawlRoute | null> {
  const results = await Promise.all(
    stops.map(async (stop) => {
      if (stop.location) {
        return {
          coord: [stop.location.lng, stop.location.lat] as LngLat,
          name: stop.venueName,
          venueId: stop.venueId,
          area: stop.location.area,
        };
      }
      try {
        if (isNationalBaseVenueId(stop.venueId)) {
          const { pub } = await fetchUkBasePubById(stop.venueId, signal);
          if (!pub || pub.id !== stop.venueId) return null;
          return { coord: [pub.lng, pub.lat] as LngLat, name: stop.venueName, venueId: pub.id, area: "" };
        }
        const res = await fetch(`/api/venue/${encodeURIComponent(stop.venueId)}`, {
          signal,
          headers: { accept: "application/json" },
        });
        if (!res.ok) {
          discardBody(res);
          return null;
        }
        const body = (await res.json()) as { venue?: unknown };
        const venue = body.venue as
          | { latitude?: unknown; longitude?: unknown; locality?: unknown; primaryBorough?: unknown }
          | undefined;
        const lat = venue?.latitude;
        const lng = venue?.longitude;
        if (typeof lat !== "number" || typeof lng !== "number") return null;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        const locality = typeof venue?.locality === "string" ? venue.locality.trim() : "";
        const primaryBorough = typeof venue?.primaryBorough === "string" ? venue.primaryBorough.trim() : "";
        const hasArea = Boolean(primaryBorough || (locality && !/^(?:london|greater london)$/i.test(locality)));
        return {
          coord: [lng, lat] as LngLat,
          name: stop.venueName,
          venueId: stop.venueId,
          area: hasArea ? venueAreaLabel({ locality, primaryBorough }) : "",
        };
      } catch {
        return null;
      }
    }),
  );
  if (results.some((row) => row === null)) return null;
  const rows = results as NonNullable<(typeof results)[number]>[];
  if (rows.length < 2) return null;
  return {
    coords: rows.map((row) => row.coord),
    names: rows.map((row) => row.name),
    venueIds: rows.map((row) => row.venueId),
    areaDescription: planRouteAreaDescription(rows.map((row) => row.area)),
  };
}

type DrawnRoute = { line: LngLat[]; source: RouteSource; segments?: WalkRouteResponse["line"] };

/** Use the venue index for swaps and the existing geometry for reorders. */
function locallyResolvedRoute(
  resolved: ResolvedPlanCrawlRoute | null,
  stops: readonly PlanCrawlRouteStop[],
): ResolvedPlanCrawlRoute | null {
  const locations = stops.flatMap((stop) => stop.location ? [stop.location] : []);
  if (locations.length >= 2 && locations.length === stops.length) {
    return {
      coords: locations.map(({ lng, lat }) => [lng, lat]),
      names: stops.map((stop) => stop.venueName),
      venueIds: stops.map((stop) => stop.venueId),
      areaDescription: planRouteAreaDescription(locations.map(({ area }) => area)),
    };
  }
  if (!resolved || stops.length !== resolved.venueIds.length) return null;
  const from = stops.map((stop) => resolved.venueIds.indexOf(stop.venueId));
  const same = from.every((index, position) => (
    index >= 0 && from.indexOf(index) === position && resolved.names[index] === stops[position]!.venueName
  ));
  if (!same) return null;
  return {
    coords: from.map((index) => resolved.coords[index]!),
    names: from.map((index) => resolved.names[index]!),
    venueIds: from.map((index) => resolved.venueIds[index]!),
    areaDescription: resolved.areaDescription,
  };
}

export default function PlanRouteMiniMap({
  stops,
  mapHref,
  variant = "card",
  drawKey,
  orderOnly = false,
  onLegs,
  sealedVenueIds = NOTHING_SEALED,
}: {
  stops: PlanCrawlRouteStop[];
  mapHref?: Route | null;
  /** `strip` is the Plan result's frameless route under its header. */
  variant?: "card" | "strip";
  /** A route that has just arrived, so its line draws itself once. */
  drawKey?: string;
  /** Part of the route goes by train, so the map draws the stop order and no walk. */
  orderOnly?: boolean;
  /** The measured walk between stops, once the walking route answers. */
  onLegs?: (venueIds: readonly string[], legs: readonly WalkLegDistance[]) => void;
  /** Stops still in their mystery envelope. The map keeps their number and never their name. */
  sealedVenueIds?: readonly string[];
}) {
  const [nearby, setNearby] = useState(false);
  const observeCanvas = useCallback((slot: HTMLDivElement | null) => {
    if (!slot) return;
    if (typeof IntersectionObserver === "undefined") {
      setNearby(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      setNearby(true);
    }, { rootMargin: "96px 0px" });
    observer.observe(slot);
    return () => observer.disconnect();
  }, []);
  const attributionSlotRef = useRef<HTMLDivElement | null>(null);
  const onLegsRef = useRef(onLegs);
  useEffect(() => {
    onLegsRef.current = onLegs;
  }, [onLegs]);
  const [resolved, setResolved] = useState<ResolvedPlanCrawlRoute | null>(null);
  const [resolvedKey, setResolvedKey] = useState<string | null>(null);
  const [drawn, setDrawn] = useState<DrawnRoute | null>(null);
  const [drawnKey, setDrawnKey] = useState<string | null>(null);

  const stopsKey = JSON.stringify(
    stops.map(({ venueId, venueName, position, location }) => ({ venueId, venueName, position, location })),
  );
  const titleId = useId();
  const descId = useId();
  const accuracyId = useId();

  const [noWebGl, setNoWebGl] = useState(false);
  useEffect(() => {
    if (!probeWebGl2().hasContext) {
      // Deferred out of the effect body (react-hooks/set-state-in-effect).
      void Promise.resolve().then(() => setNoWebGl(true));
      return;
    }
    const local = locallyResolvedRoute(resolved, stops);
    if (local) {
      let current = true;
      void Promise.resolve().then(() => {
        if (!current) return;
        setResolved(local);
        setResolvedKey(stopsKey);
        setDrawn({ line: local.coords, source: "straight" });
        setDrawnKey(stopsKey);
      });
      return () => { current = false; };
    }
    const controller = new AbortController();
    void fetchStopCoords(stops, controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      if (!next) {
        setResolved(null);
        setResolvedKey(stopsKey);
        setDrawn(null);
        setDrawnKey(stopsKey);
        return;
      }
      setResolved(next);
      setResolvedKey(stopsKey);
      setDrawn({ line: next.coords, source: "straight" });
      setDrawnKey(stopsKey);
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stopsKey]);

  useEffect(() => {
    if (!resolved || resolvedKey !== stopsKey) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(
          `/api/walk-route?stops=${encodeURIComponent(stopsParam(resolved.coords))}`,
          { signal: controller.signal, headers: { accept: "application/json" } },
        );
        if (!res.ok) {
          discardBody(res);
          return;
        }
        const body = (await res.json()) as Partial<WalkRouteResponse>;
        if (Array.isArray(body.legs) && !controller.signal.aborted) {
          onLegsRef.current?.(resolved.venueIds, body.legs as WalkLegDistance[]);
        }
        const routed = lineCoordsFromFeatureCollection(body.line);
        if (controller.signal.aborted || orderOnly || routed.length < 2) return;
        setDrawn({
          line: routed,
          source: body.source === "ors" ? "ors" : "straight",
          segments: body.line,
        });
        setDrawnKey(stopsKey);
      } catch {
        /* keep straight segments */
      }
    })();
    return () => controller.abort();
  }, [orderOnly, resolved, resolvedKey, stopsKey]);

  const localRoute = useMemo(
    () => (resolvedKey === stopsKey ? null : locallyResolvedRoute(resolved, stops)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [resolved, resolvedKey, stopsKey],
  );
  const localLine = useMemo<DrawnRoute | null>(
    () => (localRoute ? { line: localRoute.coords, source: "straight" } : null),
    [localRoute],
  );
  const activeResolved = noWebGl ? null : resolvedKey === stopsKey ? resolved : localRoute;
  const activeDrawn = drawnKey === stopsKey ? drawn : localLine;

  const sealedKey = sealedVenueIds.join(",");
  const geo = useMemo(() => {
    if (!activeResolved || !activeDrawn) return null;
    const sealed = sealedKey.split(",");
    const names = activeResolved.names.map((name, index) => sealed.includes(activeResolved.venueIds[index]!) ? "" : name);
    return planCrawlRouteGeoJSON({ ...activeResolved, names }, activeDrawn.line, activeDrawn.source);
  }, [activeResolved, activeDrawn, sealedKey]);

  if (!activeResolved || !activeDrawn || !geo) {
    // The map holds its height while the stops are located, so the content
    // under it does not jump when the map arrives. It gives the space back only
    // once there is nothing to draw (no WebGL, or fewer than two located stops).
    const settled = noWebGl || resolvedKey === stopsKey;
    if (settled) return null;
    return (
      <div className={`planRouteMiniMap${variant === "strip" ? " planRouteMiniMap--strip" : ""}`} aria-hidden="true"
        data-testid={variant === "strip" ? "plan-route-strip-pending" : "plan-route-card-pending"}>
        <div>
          <p className="planRouteMiniMap__title">{"\u00a0"}</p>
          <p className="planRouteMiniMap__accuracy">{"\u00a0"}</p>
          <div className={loadingCanvasClass} />
        </div>
      </div>
    );
  }

  const mixed = activeDrawn.source === "straight"
    && activeDrawn.segments?.features.some((feature) => feature.properties?.source === "ors");
  const count = activeResolved.coords.length;
  const title = activeResolved.areaDescription
    ? `Route map: ${count} stops ${activeResolved.areaDescription}`
    : `Route map: ${count} stops`;
  const spokenStops = geo.routeStops.features.map((stop, index) => stop.properties?.name || `stop ${index + 1}`).join(", ");
  const description = activeDrawn.source === "straight"
    ? `Approximate stop order between ${spokenStops}.`
    : `Walking route between ${spokenStops}.`;

  const labelledBy = activeDrawn.source === "straight"
    ? `${titleId} ${accuracyId} ${descId}`
    : `${titleId} ${descId}`;
  const preview = (
    <>
      <p id={titleId} className="planRouteMiniMap__title">
        {title}
      </p>{" "}
      <p id={accuracyId} className="planRouteMiniMap__accuracy">{activeDrawn.source === "ors" ? "Solid lines follow the walking route." : mixed ? "Dashed legs are straight-line estimates." : "Dashed lines show stop order only."}</p>
      {" "}
      <p id={descId} className="planRouteMiniMap__srOnly">
        {description}
      </p>
      {variant === "strip" || nearby ? (
        <PlanCrawlRouteMapCanvas
          drawKey={drawKey}
          stopCoords={activeResolved.coords}
          routeLine={activeDrawn.segments ?? geo.routeLine}
          routeStops={geo.routeStops}
          lineCoords={activeDrawn.line}
          attributionSlotRef={attributionSlotRef}
        />
      ) : (
        <div ref={observeCanvas} className={loadingCanvasClass} aria-hidden="true" />
      )}
    </>
  );

  const map = (
    <div
      className={`planRouteMiniMap planRouteMiniMap--in${variant === "strip" ? " planRouteMiniMap--strip" : ""}`}
      data-source={activeDrawn.source}
      data-testid={variant === "strip" ? "plan-route-strip" : undefined}
    >
      {mapHref ? (
        <Link<string> className="planRouteMiniMap--clickable" href={mapHref} prefetch={false} aria-labelledby={labelledBy}>
          {preview}
        </Link>
      ) : (
        <div role="group" aria-labelledby={labelledBy}>
          {preview}
        </div>
      )}
      {/* MapLibre's credit button cannot sit inside this link or inside the
          aria-hidden canvas: either one is a nested or hidden control. */}
      <div ref={attributionSlotRef} className="planRouteMiniMap__attrib" />
    </div>
  );
  return <CrawlPresentationBoundary fallback={null}>{map}</CrawlPresentationBoundary>;
}
