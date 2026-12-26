"use client";

import { useEffect, useState } from "react";

import type { DraftStop } from "@/components/plan/PlanComposer";
import PlanManualStops from "@/components/plan/PlanManualStops";
import { usePlanDrinkPrices } from "@/components/plan/usePlanPriceAbsence";
import { CITIES, DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import type { PlanDrink } from "@/lib/planDrinkServing";
import type { EditableStop } from "@/lib/planRouteEditor";
import type { MeasuredLegMinutes } from "@/lib/planRouteView";
import { planStopsAhead, type PlanNight } from "@/lib/planStopsAhead";
import { planVenueOptions, type PlanVenueOption } from "@/lib/planVenueOptions";
import { discardBody } from "@/lib/responseBody";

const NO_MEASURED_LEGS: MeasuredLegMinutes = new Map();

export default function PlanSavedStopEditor({ night, stops, cityId = DEFAULT_CITY_ID, drink, disabled, onChange, lockedFirstVenueId, swapVenueId }: {
  night: PlanNight;
  stops: EditableStop[];
  lockedFirstVenueId?: string | null;
  swapVenueId?: string | null;
  cityId?: CityId;
  drink: PlanDrink;
  disabled: boolean;
  onChange: (stops: EditableStop[], status: string) => void;
}) {
  const [keys] = useState(() => new Map<string, number>());
  const draftStops: DraftStop[] = planStopsAhead(night, stops).map(({ venueId, venueName, selectedDrinkPriceEvidence, alternatives, closure }) => {
    if (!keys.has(venueId)) keys.set(venueId, keys.size + 1);
    return { key: keys.get(venueId) ?? 0, venueId, venueName, selectedDrinkPriceEvidence, closure, alternatives: alternatives ?? [] };
  });
  const [attempt, setAttempt] = useState(0);
  const [index, setIndex] = useState<{ pubs: PlanVenueOption[]; status: "reading" | "read" | "failed" }>({ pubs: [], status: "reading" });
  const { pricedVenues, allowPintPrices } = usePlanDrinkPrices(index.pubs, drink, null);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await fetch(CITIES[cityId].slimVenuesPath, { signal });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Could not read pubs");
        }
        const pubs = planVenueOptions(await response.json());
        if (!signal.aborted) setIndex({ pubs, status: "read" });
      } catch {
        if (!signal.aborted) setIndex({ pubs: [], status: "failed" });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt, cityId]);

  return (
    <fieldset className="planOwnCrawl planOwnCrawl__controls" disabled={disabled}>
      <PlanManualStops lockedFirstVenueId={lockedFirstVenueId} swapVenueId={swapVenueId} stops={draftStops} venues={pricedVenues} measured={NO_MEASURED_LEGS} indexStatus={index.status}
        prices={{ allowPintPrices }} onRetry={() => {
          setIndex({ pubs: [], status: "reading" });
          setAttempt(attempt + 1);
        }}
        onChange={(next, status) => {
          onChange(next.map(({ venueId, venueName, selectedDrinkPriceEvidence }, position) => ({
            venueId, venueName, selectedDrinkPriceEvidence, position,
          })), status);
        }} />
    </fieldset>
  );
}
