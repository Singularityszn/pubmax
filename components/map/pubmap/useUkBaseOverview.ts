"use client";

import { useEffect, useMemo, useState } from "react";
import type * as maplibregl from "maplibre-gl";

import { UK_BASE_OVERVIEW_SOURCE } from "@/components/map/canvas/ukBaseOverviewLayers";
import {
  loadUkBaseOverview,
  publishDrawnUkBaseOverview,
  ukBaseOverviewToGeoJSON,
  ukBaseOverviewWithin,
  type UkBaseOverviewPoint,
} from "@/lib/ukBaseOverview";

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

type Options = {
  mapRef: React.MutableRefObject<maplibregl.Map | null>;
  mapReady: boolean;
  applyToMap: (key: string, fn: (map: maplibregl.Map) => void) => void;
  /** Reseeded by buildScene after a theme setStyle wipes every source. */
  dataRef: React.MutableRefObject<GeoJSON.FeatureCollection>;
  minZoom: number;
  held: boolean;
  suspended: boolean;
  /** The highest pint a bubble may say, or null when bubbles say counts alone. */
  maxPintGbp: number | null;
};

// The base layer's bubbles below its zoom gate (lib/ukBaseOverview.ts).
// The overview shares the base layer's first-pin hold. A London opening at
// the gate never fetches it. Delivery rules: public/data/uk_base/README.md.
export function useUkBaseOverview({
  mapRef,
  mapReady,
  applyToMap,
  dataRef,
  minZoom,
  held,
  suspended,
  maxPintGbp,
}: Options): void {
  const [points, setPoints] = useState<UkBaseOverviewPoint[] | null>(null);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map || held || suspended || points) return;
    let cancelled = false;
    const loadBelowGate = () => {
      if (map.getZoom() >= minZoom) return;
      void loadUkBaseOverview().then((loaded) => {
        if (!cancelled && loaded) setPoints(loaded);
      });
    };
    loadBelowGate();
    map.on("zoomend", loadBelowGate);
    return () => {
      cancelled = true;
      map.off("zoomend", loadBelowGate);
    };
  }, [held, mapReady, mapRef, minZoom, points, suspended]);

  const drawn = useMemo(
    () => (points && !suspended ? ukBaseOverviewWithin(points, maxPintGbp) : null),
    [maxPintGbp, points, suspended],
  );

  useEffect(() => {
    publishDrawnUkBaseOverview(drawn);
    return () => publishDrawnUkBaseOverview(null);
  }, [drawn]);

  useEffect(() => {
    const data = drawn ? ukBaseOverviewToGeoJSON(drawn) : EMPTY;
    dataRef.current = data;
    applyToMap("uk-base-overview:data", (map) => {
      (map.getSource(UK_BASE_OVERVIEW_SOURCE) as maplibregl.GeoJSONSource | undefined)?.setData(data);
    });
  }, [applyToMap, dataRef, drawn]);
}
