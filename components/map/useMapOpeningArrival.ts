"use client";

import { useContext, useEffect, useRef, useState, type RefObject } from "react";
import { useSearchParams } from "next/navigation";

import { BoroughBoundsContext } from "@/components/map/boroughBoundsContext";
import { boroughBoundsForQuery } from "@/lib/queryBoroughBounds";
import { boroughQueryCenter, resolveArrivalQueryRestore } from "@/lib/mapArrival";
import type { Locality } from "@/lib/localities";
import { mapArrivalFrame, searchParamsQuery } from "@/lib/pubMap";
import { parseMapAreaArrival } from "@/lib/mapAreaArrival";
import type { NightArea } from "@/lib/nightAreas";

export function useMapOpeningArrival(input: Omit<Parameters<typeof mapArrivalFrame>[0], "search">) {
  const routerParams = useSearchParams();
  const [arrival] = useState(() => {
    // The router destination can precede its browser-history commit. Snapshot
    // it once so the map's own later query writes do not become new arrivals.
    const query = searchParamsQuery(routerParams);
    const search = routerParams == null
      ? (typeof window === "undefined" ? "" : window.location.search)
      : (query ? `?${query}` : "");
    return {
      search,
      frame: mapArrivalFrame({ ...input, search }),
      area: parseMapAreaArrival(search, input.cityId),
    };
  });
  return arrival;
}

export function useNamedMapAreaArrival({ area, ready, readerActed, onSelect }: {
  area: NightArea | null;
  ready: boolean;
  readerActed: RefObject<boolean>;
  onSelect: (area: NightArea) => void;
}) {
  const spent = useRef(false);
  useEffect(() => {
    if (!area || spent.current) return;
    if (readerActed.current) {
      spent.current = true;
      return;
    }
    if (!ready) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled || spent.current) return;
      spent.current = true;
      if (readerActed.current) return;
      onSelect(area);
    });
    return () => { cancelled = true; };
  }, [area, ready, readerActed, onSelect]);
}

/** An explicit selection owns its sheet. A restored search only frames pins.
 * On narrow screens, the first tiles may not contain a single matching pin. */
export function useMapQueryArrival({
  arrivalSearch, currentQuery, mapReady, selectedVenueId, matchCount, localities,
  readerActed, claimQuery, setSearchFitToken, moveMapCameraTo, focusArea,
}: Omit<Parameters<typeof resolveArrivalQueryRestore>[0], "didRestore"> & {
  localities: readonly Locality[];
  focusArea?: () => void;
  readerActed: RefObject<boolean>;
  claimQuery: (query: string) => void;
  setSearchFitToken: (update: (previous: number) => number) => void;
  moveMapCameraTo: (camera: { center: [number, number]; zoom: number }, persist: boolean) => void;
}) {
  const spent = useRef(false);
  const boroughBounds = useContext(BoroughBoundsContext);
  useEffect(() => {
    const restore = resolveArrivalQueryRestore({
      arrivalSearch, currentQuery, mapReady, selectedVenueId, matchCount, didRestore: spent.current,
    });
    // The canvas starts on the full borough before the first matching pins load.
    if (restore === "retire" || boroughBoundsForQuery(arrivalSearch, boroughBounds)) {
      spent.current = true;
      if (selectedVenueId && currentQuery) claimQuery(currentQuery);
      return;
    }
    if (!mapReady || readerActed.current) return;
    const center = restore === "wait" ? boroughQueryCenter(currentQuery, localities) : null;
    if (restore === "wait" && !center && !focusArea) return;
    const handle = window.setTimeout(() => {
      if (readerActed.current) return;
      spent.current = true;
      claimQuery(currentQuery);
      if (focusArea) focusArea();
      else if (center) moveMapCameraTo({ center, zoom: 12 }, false);
      else setSearchFitToken((token) => token + 1);
    }, 0);
    return () => window.clearTimeout(handle);
  }, [arrivalSearch, boroughBounds, currentQuery, mapReady, selectedVenueId, matchCount, localities,
    readerActed, claimQuery, setSearchFitToken, moveMapCameraTo, focusArea]);
}
