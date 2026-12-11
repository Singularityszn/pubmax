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

type ReadyPriceIndex = {
  key: string;
  status: "ready";
  venues: ReturnType<typeof planVenueOptions>;
  zoneIndex: ZonePintIndex;
};
type PriceIndex = ReadyPriceIndex | { key: string; status: "failed" };

export function usePlanRoutePriceEstimates(
  stops: readonly RoutePriceStop[],
  cityId: CityId | null,
  allowPintPrices: boolean,
): { estimates: ReadonlyMap<string, number>; loadingVenueIds: ReadonlySet<string> } {
  const [index, setIndex] = useState<PriceIndex | null>(null);
  const venueIds = useMemo(() => stops
    .filter((stop) => !stop.listedPint && !stop.hasSelectedDrinkPriceEvidence)
    .map(({ venueId }) => venueId).join("\u001f"), [stops]);
  const indexKey = `${cityId}:${venueIds}`;
  const matchingIndex = index?.key === indexKey ? index : null;
  const currentIndex = matchingIndex?.status === "ready" ? matchingIndex : null;
  const indexFailed = matchingIndex?.status === "failed";
  const slimVenuesPath = cityId ? CITIES[cityId]?.slimVenuesPath : "";

  useEffect(() => {
    if (!allowPintPrices || !cityId || !venueIds || !slimVenuesPath) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(slimVenuesPath, { signal: controller.signal });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Could not read pubs");
        }
        const payload: unknown = await response.json();
        if (!controller.signal.aborted) {
          setIndex({
            key: indexKey,
            status: "ready",
            venues: planVenueOptions(payload),
            zoneIndex: zonePintIndexFromSlimPayload(payload, new Date().toISOString()),
          });
        }
      } catch {
        if (!controller.signal.aborted) setIndex({ key: indexKey, status: "failed" });
      }
    })();
    return () => controller.abort();
  }, [allowPintPrices, cityId, indexKey, slimVenuesPath, venueIds]);

  const venueById = useMemo(() => new Map(currentIndex?.venues.map((venue) => [venue.id, venue]) ?? []), [currentIndex]);
  const missingPriceIds = useMemo(() => {
    if (!currentIndex || !allowPintPrices) return [];
    return stops.filter((stop) => !stop.listedPint && !stop.hasSelectedDrinkPriceEvidence
      && venueById.get(stop.venueId)?.hasRecordedPrice === false)
      .map(({ venueId }) => venueId);
  }, [allowPintPrices, currentIndex, stops, venueById]);
  const missingPriceIdsKey = [...new Set(missingPriceIds)].join("\u001f");
  const stableMissingPriceIds = useMemo(() => missingPriceIdsKey ? missingPriceIdsKey.split("\u001f") : [], [missingPriceIdsKey]);
  const { presence, loading: pricePresenceLoading } = usePublicPricePresence(stableMissingPriceIds, cityId);

  return useMemo(() => {
    const loadingVenueIds = new Set<string>();
    if (!allowPintPrices || !cityId || !slimVenuesPath) return { estimates: new Map(), loadingVenueIds };
    if (!currentIndex) {
      if (!indexFailed) {
        for (const stop of stops) {
          if (!stop.listedPint && !stop.hasSelectedDrinkPriceEvidence) loadingVenueIds.add(stop.venueId);
        }
      }
      return { estimates: new Map(), loadingVenueIds };
    }
    if (pricePresenceLoading) for (const venueId of stableMissingPriceIds) loadingVenueIds.add(venueId);
    const estimates = new Map<string, number>();
    for (const stop of stops) {
      if (stop.listedPint || presence.get(stop.venueId) !== "absent") continue;
      const venue = venueById.get(stop.venueId);
      if (!venue || venue.hasRecordedPrice !== false) continue;
      const estimate = stopZoneEstimate(
        {},
        venue,
        currentIndex.zoneIndex,
      );
      if (estimate) estimates.set(stop.venueId, estimate.pence);
    }
    return { estimates, loadingVenueIds };
  }, [allowPintPrices, cityId, currentIndex, indexFailed, presence, pricePresenceLoading, slimVenuesPath, stableMissingPriceIds, stops, venueById]);
}
