"use client";

import { useEffect, useState } from "react";
import { FROM_THE_PUB_LABEL, operatorServiceDay, type PubDayFact } from "@/lib/operatorFacts";
import { offerDays } from "@/lib/operatorOffers";
import { discardBody } from "@/lib/responseBody";

type StopDeals = ReadonlyMap<string, PubDayFact>;
const NONE: StopDeals = new Map();

/**
 * Each stop's own deal for the plan's London night, newest first per pub. One read for all stops,
 * after the plan has drawn. A plan for a night that is over, a failed read and a pub with no deal
 * all show no line.
 */
export function usePlanStopDeals(venueKey: string, startTime: string): StopDeals {
  const [read, setRead] = useState<{ key: string; deals: StopDeals } | null>(null);
  const key = venueKey + "@" + startTime;
  useEffect(() => {
    const start = Date.parse(startTime);
    if (!venueKey || !Number.isFinite(start)) return;
    const night = operatorServiceDay(start);
    const now = Date.now();
    if (night !== operatorServiceDay(now) && !offerDays(now).includes(night)) return;
    const controller = new AbortController();
    void fetch("/api/operator-facts?day=" + night + "&kind=offer&venues=" + encodeURIComponent(venueKey), { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          discardBody(response);
          return;
        }
        const body: { facts?: PubDayFact[] } = await response.json();
        const deals = new Map<string, PubDayFact>();
        for (const deal of Array.isArray(body.facts) ? body.facts : []) if (!deals.has(deal.venueId)) deals.set(deal.venueId, deal);
        if (!controller.signal.aborted) setRead({ key: venueKey + "@" + startTime, deals });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [venueKey, startTime]);
  return read && read.key === key ? read.deals : NONE;
}

/** The deal in the pub's own words. Its time is free text and is shown as written. */
export default function PlanStopDeal({ deal, small = false }: {
  deal: PubDayFact | undefined;
  /** On the invite it is one more small line under the pub's name. */
  small?: boolean;
}) {
  if (!deal) return null;
  const words = <><span>{FROM_THE_PUB_LABEL}:</span> {deal.title}{deal.detail ? ", " + deal.detail : ""}</>;
  return small ? <small data-plan-stop-deal>{words}</small> : <p className="planRoute__pubDeal" data-plan-stop-deal>{words}</p>;
}
