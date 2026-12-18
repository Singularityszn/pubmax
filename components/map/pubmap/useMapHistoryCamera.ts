"use client";

import { useEffect, useRef } from "react";

import { readMapHistoryCamera, withMapHistoryCamera, withoutMapHistoryCamera } from "@/lib/mapHistoryCamera";
import { MAP_LOCATION_EXPOSURE_EVENT, mapLocationWasExposed } from "@/lib/mapLocationExposure";
import type { MapViewportSnapshot } from "@/lib/mobileShell";

/** The camera this history entry held when the reader left it, for a clean arrival only. */
export function initialMapHistoryCamera(arrivalSearch: string): MapViewportSnapshot | null {
  if (arrivalSearch || typeof window === "undefined" || mapLocationWasExposed()) return null;
  return readMapHistoryCamera(window.history.state);
}

/**
 * Keep the settled camera on the map's own history entry, so Back, Forward and
 * a reload return to the view the reader left. A location request erases it.
 */
export function useMapHistoryCamera(viewport: MapViewportSnapshot, enabled: boolean): void {
  const pathRef = useRef<string | null>(null);

  useEffect(() => {
    pathRef.current = window.location.pathname;
    const erase = () => {
      window.history.replaceState(withoutMapHistoryCamera(window.history.state), "", window.location.href);
    };
    window.addEventListener(MAP_LOCATION_EXPOSURE_EVENT, erase);
    return () => window.removeEventListener(MAP_LOCATION_EXPOSURE_EVENT, erase);
  }, []);

  useEffect(() => {
    if (!enabled || mapLocationWasExposed()) return;
    if (window.location.pathname !== pathRef.current) return;
    window.history.replaceState(withMapHistoryCamera(window.history.state, viewport), "", window.location.href);
  }, [enabled, viewport]);
}
