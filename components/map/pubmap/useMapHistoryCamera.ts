"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CityId } from "@/lib/cities";
import { lastMapView, rememberMapView } from "@/lib/mapHistoryCamera";
import { MAP_LOCATION_EXPOSURE_EVENT, mapLocationWasExposed } from "@/lib/mapLocationExposure";
import type { MapViewportSnapshot } from "@/lib/mobileShell";
import { subscribeDeviceAccountSession } from "@/lib/deviceAccountIdentity";

function sameCentre(a: [number, number], b: [number, number]) {
  return Math.abs(a[0] - b[0]) <= 1e-6 && Math.abs(a[1] - b[1]) <= 1e-6;
}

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
    if (!gesture && (!place || !sameCentre(place, view.center))) {
      setCandidate((held) => held && sameCentre(held.center, view.center) ? held : null);
      return;
    }
    target.current = null;
    rememberMapView(cityId, view);
    setCandidate(view);
  }

  const dismiss = useCallback(() => setDismissed(true), []);
  return { initial, candidate, beginPlace, settled, offer: !!candidate && !dismissed, dismiss };
}
