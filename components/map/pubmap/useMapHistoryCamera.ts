"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CityId } from "@/lib/cities";
import { lastMapView, rememberMapView } from "@/lib/mapHistoryCamera";
import { MAP_LOCATION_EXPOSURE_EVENT, mapLocationWasExposed } from "@/lib/mapLocationExposure";
import type { MapViewportSnapshot } from "@/lib/mobileShell";
import { subscribeDeviceAccountSession } from "@/lib/deviceAccountIdentity";

export function useMapHistoryCamera(cityId: CityId, cleanArrival: boolean, enabled: boolean) {
  const [initial] = useState(() => cleanArrival && enabled ? lastMapView(cityId) : null);
  const [candidate, setCandidate] = useState<MapViewportSnapshot | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const target = useRef<[number, number] | null>(null);
  const beginPlace = useCallback((center: [number, number] | null) => {
    target.current = center;
    setCandidate(null);
  }, []);
  useEffect(() => {
    const clear = () => beginPlace(null);
    const detach = subscribeDeviceAccountSession(clear);
    window.addEventListener(MAP_LOCATION_EXPOSURE_EVENT, clear);
    return () => {
      detach();
      window.removeEventListener(MAP_LOCATION_EXPOSURE_EVENT, clear);
    };
  }, [beginPlace]);

  function settled(view: MapViewportSnapshot, gesture: boolean) {
    if (!enabled || mapLocationWasExposed()) return;
    const place = target.current;
    if (!gesture && (!place || place.some((n, i) => Math.abs(n - view.center[i]) > 1e-6))) {
      setCandidate((held) => held && held.center.every((n, i) => n === view.center[i]) ? held : null);
      return;
    }
    target.current = null;
    rememberMapView(cityId, view);
    setCandidate(view);
  }

  const dismiss = useCallback(() => setDismissed(true), []);
  return { initial, candidate, beginPlace, settled, offer: !!candidate && !dismissed, dismiss };
}
