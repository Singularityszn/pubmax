"use client";

import { useMemo } from "react";
import type { DraftStop } from "@/components/plan/PlanComposer";
import type { PlanVenueOption } from "@/lib/planVenueOptions";

export function usePlanPriceAbsence(
  stops: readonly DraftStop[],
  venues: readonly PlanVenueOption[],
) {
  const venueById = useMemo(() => new Map(venues.map((venue) => [venue.id, venue])), [venues]);
  const priceStops = useMemo(() => stops.map((stop) => stop.priceKind === "estimated"
    ? { ...stop, estimatedPintPricePence: undefined, priceKind: undefined } : stop), [stops]);
  return { priceStops, venueById };
}
