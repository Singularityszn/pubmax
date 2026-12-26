"use client";

import { useMemo } from "react";
import { useSearchedBeerPrices } from "@/components/map/pubmap/useSearchedBeerPrices";
import type { DraftStop } from "@/components/plan/PlanComposer";
import { usePublicPricePresence } from "@/components/usePublicPricePresence";
import { selectedPlanBeer, type PlanDrink } from "@/lib/planDrinkServing";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { planDrinkName } from "@/lib/planStopDrinkPrice";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { priceStandingFigure, priceStandingFor } from "@/lib/priceTier";
import { withZoneEstimate } from "@/lib/zonePriceEstimate";
import type { ZonePintIndex } from "@/lib/zones";

/** Manual additions use the map's price for the same beer as the generated stops. */
export function usePlanDrinkPrices(venues: PlanVenueOption[], drink: PlanDrink | null, zoneIndex: ZonePintIndex | null) {
  const allowPintPrices = !drink || planUsesPintPrices(drink);
  const beer = selectedPlanBeer(drink);
  const beerId = beer?.id;
  const result = useSearchedBeerPrices(beerId ?? null);
  const pricedVenues = useMemo(() => {
    if (!beerId) return venues;
    return venues.map((venue): PlanVenueOption => {
      const pounds = result.status === "ready" ? result.prices.get(venue.id) : undefined;
      return {
        ...venue,
        estimate: undefined,
        listedPint: pounds ? {
          beerId, pence: Math.round(pounds * 100), sourceLabel: null, sourceUrl: null, observedAt: null,
        } : undefined,
      };
    });
  }, [beerId, result, venues]);
  return {
    pricedVenues,
    allowPintPrices,
    drinkLabel: allowPintPrices ? beer?.label : planDrinkName(drink),
    displayZoneIndex: allowPintPrices && !beer ? zoneIndex : null,
  };
}

export type StopZoneEstimate = { stamp: { text: string; bandClass: string }; pence: number; label: string } | null;

export function stopZoneEstimate(
  stop: Pick<DraftStop, "selectedDrinkPriceEvidence" | "estimatedPintPricePence">,
  venue: PlanVenueOption | undefined,
  zoneIndex: ZonePintIndex | null,
): StopZoneEstimate {
  if (stop.selectedDrinkPriceEvidence || typeof stop.estimatedPintPricePence === "number" || venue?.hasRecordedPrice !== false) return null;
  const { estimate } = withZoneEstimate({ estimate: venue?.estimate ?? null }, venue?.zone, zoneIndex);
  const text = estimate ? priceStandingFigure(priceStandingFor({ estimate })) : null;
  return estimate && text ? {
    stamp: { text, bandClass: "" },
    pence: Math.round(estimate.priceGbp * 100),
    label: "Pint price",
  } : null;
}

export function usePlanPriceAbsence(
  stops: readonly DraftStop[],
  venues: readonly PlanVenueOption[],
  zoneIndex: ZonePintIndex | null,
  refreshKey: number,
) {
  const venueById = useMemo(() => new Map(venues.map((venue) => [venue.id, venue])), [venues]);
  const venueIds = useMemo(() => [...new Set(stops
    .filter((stop) => (stop.priceKind === "estimated" && !stop.selectedDrinkPriceEvidence)
      || stopZoneEstimate(stop, venueById.get(stop.venueId), zoneIndex))
    .map((stop) => stop.venueId))], [stops, venueById, zoneIndex]);
  const { presence } = usePublicPricePresence(venueIds, refreshKey);
  const publicPriceAbsent = useMemo(() => new Set([...presence]
    .filter(([, value]) => value === "absent").map(([id]) => id)), [presence]);
  const priceStops = useMemo(() => stops.map((stop) => stop.priceKind === "estimated" && !publicPriceAbsent.has(stop.venueId)
    ? { ...stop, estimatedPintPricePence: undefined, priceKind: undefined } : stop), [stops, publicPriceAbsent]);
  return { priceStops, publicPriceAbsent, venueById };
}
