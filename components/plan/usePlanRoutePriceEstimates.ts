"use client";

import { useEffect, useMemo, useState } from "react";

import { usePublicPricePresence } from "@/components/usePublicPricePresence";
import { stopZoneEstimate } from "@/components/plan/usePlanPriceAbsence";
import { CITIES, type CityId } from "@/lib/cities";
import { planVenueOptions } from "@/lib/planVenueOptions";
import { discardBody } from "@/lib/responseBody";
import { zonePintIndexFromSlimPayload } from "@/lib/zonePriceEstimate";
import type { ZonePintIndex } from "@/lib/zones";

type RoutePriceStop = {
  venueId: string;
  hasSelectedDrinkPriceEvidence: boolean;
  listedPint?: { pence: number } | null;
};

type PriceIndex = {
  key: string;
  venues: ReturnType<typeof planVenueOptions>;
  zoneIndex: ZonePintIndex;
};

export function usePlanRoutePriceEstimates(
  stops: readonly RoutePriceStop[],
  cityId: CityId,
  allowPintPrices: boolean,
): ReadonlyMap<string, number> {
  const [index, setIndex] = useState<PriceIndex | null>(null);
  const venueIds = useMemo(() => stops
    .filter((stop) => !stop.listedPint && !stop.hasSelectedDrinkPriceEvidence)
    .map(({ venueId }) => venueId).join("\u001f"), [stops]);
  const indexKey = `${cityId}:${venueIds}`;
  const currentIndex = index?.key === indexKey ? index : null;

  useEffect(() => {
    if (!allowPintPrices || !venueIds) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(CITIES[cityId].slimVenuesPath, { signal: controller.signal });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Could not read pubs");
        }
        const payload: unknown = await response.json();
        if (!controller.signal.aborted) {
          setIndex({
            key: indexKey,
            venues: planVenueOptions(payload),
            zoneIndex: zonePintIndexFromSlimPayload(payload, new Date().toISOString()),
          });
        }
      } catch {
        if (!controller.signal.aborted) setIndex(null);
      }
    })();
    return () => controller.abort();
  }, [allowPintPrices, cityId, indexKey, venueIds]);

  const venueById = useMemo(() => new Map(currentIndex?.venues.map((venue) => [venue.id, venue]) ?? []), [currentIndex]);
  const missingPriceIds = useMemo(() => {
    if (!currentIndex || !allowPintPrices) return [];
    return stops.filter((stop) => !stop.listedPint && !stop.hasSelectedDrinkPriceEvidence
      && venueById.get(stop.venueId)?.hasRecordedPrice !== true)
      .map(({ venueId }) => venueId);
  }, [allowPintPrices, currentIndex, stops, venueById]);
  const missingPriceIdsKey = [...new Set(missingPriceIds)].join("\u001f");
  const stableMissingPriceIds = useMemo(() => missingPriceIdsKey ? missingPriceIdsKey.split("\u001f") : [], [missingPriceIdsKey]);
  const presence = usePublicPricePresence(stableMissingPriceIds, cityId);

  return useMemo(() => {
    if (!currentIndex || !allowPintPrices) return new Map();
    const estimates = new Map<string, number>();
    for (const stop of stops) {
      if (stop.listedPint || presence.get(stop.venueId) !== "absent") continue;
      const venue = venueById.get(stop.venueId);
      if (!venue || venue.hasRecordedPrice === true) continue;
      const estimate = stopZoneEstimate(
        {},
        { ...venue, hasRecordedPrice: false },
        currentIndex.zoneIndex,
      );
      if (estimate) estimates.set(stop.venueId, estimate.pence);
    }
    return estimates;
  }, [allowPintPrices, currentIndex, presence, stops, venueById]);
}
