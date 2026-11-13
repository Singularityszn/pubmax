"use client";

import { useEffect, useRef, useState } from "react";
import type { Map } from "maplibre-gl";
import { startMapLoadTiming } from "@/lib/mapLoadTiming";
import { paintedPinCounts } from "@/components/map/canvas/paintedPins";

export function useMapLoadTiming(map: Map | null): void {
  const [mountMs] = useState(() =>
    typeof performance === "undefined" ? 0 : performance.now());
  const counts = useRef({ venueCount: 0, pricedVenueCount: 0 });
  const onRender = useRef<(() => void) | null>(null);
  useEffect(
    () => startMapLoadTiming({
      mountMs,
      venueCount: () => counts.current.venueCount,
      pricedVenueCount: () => counts.current.pricedVenueCount,
      subscribeToRender: (listener) => {
        onRender.current = listener;
        return () => { onRender.current = null; };
      },
    }),
    [mountMs],
  );
  useEffect(() => {
    counts.current = { venueCount: 0, pricedVenueCount: 0 };
    if (!map) return;
    const rendered = () => {
      if (onRender.current) {
        counts.current = paintedPinCounts(map);
        onRender.current();
      }
      if (!onRender.current) map.off("render", rendered);
    };
    map.on("render", rendered);
    return () => { map.off("render", rendered); };
  }, [map]);
}
