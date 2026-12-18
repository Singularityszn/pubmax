"use client";

import { DEFAULT_CITY_ID } from "@/lib/cities";
import { useMapSession, type MapEntry } from "./useMapSession";
import { useMapPriceInputs } from "./useMapPriceInputs";
import { useMapViewportData } from "./useMapViewportData";
import { useLiveMapPins } from "./useLiveMapPins";

export function useLiveMap(entry: MapEntry) {
  const { zonePintIndex } = entry;
  const cityId = entry.cityId ?? DEFAULT_CITY_ID;
  const session = useMapSession(cityId, entry);
  const filters = useMapPriceInputs(cityId, session);
  const viewport = useMapViewportData(cityId, session, filters);
  const pins = useLiveMapPins(cityId, zonePintIndex, session, filters, viewport);
  return { cityId, session, filters, viewport, pins };
}

export type LiveMapModel = ReturnType<typeof useLiveMap>;
