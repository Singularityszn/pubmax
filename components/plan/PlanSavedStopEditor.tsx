"use client";

import { useEffect, useState } from "react";

import type { DraftStop } from "@/components/plan/PlanComposer";
import PlanManualStops from "@/components/plan/PlanManualStops";
import PlanRouteMiniMap from "@/components/plan/PlanRouteMiniMap";
import { CITIES, DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import { buildCrawlMapHref } from "@/lib/crawlUrl";
import type { EditableStop } from "@/lib/planRouteEditor";
import { measuredLegMinutes, type MeasuredLegMinutes } from "@/lib/planRouteView";
import { planVenueOptions, type PlanVenueOption } from "@/lib/planVenueOptions";
import { discardBody } from "@/lib/responseBody";

export default function PlanSavedStopEditor({ initialStops, cityId = DEFAULT_CITY_ID, allowPintPrices, disabled, onChange }: {
  initialStops: EditableStop[];
  cityId?: CityId;
  allowPintPrices: boolean;
  disabled: boolean;
  onChange: (stops: EditableStop[], status: string) => void;
}) {
  const [stops, setStops] = useState<DraftStop[]>(() => initialStops.map(({ position, alternatives, ...stop }) => ({ ...stop, key: position, alternatives: alternatives ?? [] })));
  const [attempt, setAttempt] = useState(0);
  const [index, setIndex] = useState<{ pubs: PlanVenueOption[]; status: "reading" | "read" | "failed" }>({ pubs: [], status: "reading" });
  const [measured, setMeasured] = useState<MeasuredLegMinutes>(() => new Map());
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

  const venues = new Map(index.pubs.map((pub) => [pub.id, pub]));
  const route = stops.map(({ venueId, venueName }, position) => {
    const pub = venues.get(venueId);
    const location = pub?.lat !== undefined && pub.lng !== undefined ? { lat: pub.lat, lng: pub.lng, area: pub.borough ?? "" } : undefined;
    return { venueId, venueName, position, location };
  });

  return (
    <fieldset className="planOwnCrawl planOwnCrawl__controls" disabled={disabled}>
      <PlanManualStops stops={stops} venues={index.pubs} measured={measured} indexStatus={index.status}
        prices={{ allowPintPrices }} onRetry={() => {
          setIndex({ pubs: [], status: "reading" });
          setAttempt(attempt + 1);
        }}
        onChange={(next, status) => {
          setStops(next);
          onChange(next.map(({ venueId, venueName, selectedDrinkPriceEvidence }, position) => ({
            venueId, venueName, selectedDrinkPriceEvidence, position,
          })), status);
        }} />
      {route.length > 1 ? (
        <PlanRouteMiniMap stops={route} mapHref={buildCrawlMapHref(route.map(({ venueId }) => venueId))}
          variant="strip" onLegs={(ids, legs) => setMeasured((current) => new Map([...current, ...measuredLegMinutes(ids, legs)]))} />
      ) : null}
    </fieldset>
  );
}
