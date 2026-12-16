"use client";

import { useSearchParams } from "next/navigation";
import { createContext, useContext, useMemo, useState } from "react";
import { boroughBoundsForQuery, type BoroughBounds } from "@/lib/queryBoroughBounds";

export const BoroughBoundsContext = createContext<readonly BoroughBounds[]>([]);

export function useBoroughOpening(
  fitQuery: boolean,
  view: { center: [number, number]; zoom: number; bearing: number; pitch: number },
) {
  const choices = useContext(BoroughBoundsContext);
  const params = useSearchParams();
  const [borough] = useState(() => {
    if (!fitQuery || !choices.length) return null;
    const search = params ? `?${params.toString()}` : typeof window === "undefined" ? "" : window.location.search;
    return boroughBoundsForQuery(search, choices);
  });
  // The first viewport decides which cells arrive. A later camera move
  // alone can leave the pub list answering with the old area's streets.
  const mapView = useMemo(() => {
    if (!borough) return view;
    const [, west, south, east, north] = borough;
    const center: [number, number] = [(west + east) / 2, (south + north) / 2];
    return { ...view, center };
  }, [borough, view]);
  return { borough, mapView };
}
