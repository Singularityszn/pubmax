"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";

import PlanNightPresentation, { MysteryStopTitle } from "@/components/plan/PlanNightPresentation";
import { usePlanCopy } from "@/components/plan/usePlanCopy";
import Screen from "@/components/ui/screen";
import { markActivePlan } from "@/lib/activePlan";
import { formatPence } from "@/lib/formatGbp";
import type { PlanState } from "@/lib/plan";
import { planCopyMystery, type PlanCopy } from "@/lib/planDeviceCopy";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { listPlanMutationOutbox, subscribePlanMutationOutbox } from "@/lib/planMutationOutbox";
import { formatPlanStartLabel, planVisitedRevealPositions } from "@/lib/planPresentation";
import { routePriceLabel, routePriceTotals } from "@/lib/planRouteView";
import { cleanSelectedDrinkPriceEvidence, selectedDrinkReportDate } from "@/lib/planSelectedDrinkPriceEvidence";
import { NO_PRICE_YET, NO_PRICES_YET, planDrinkName, planStopDrinkPence } from "@/lib/planStopDrinkPrice";
import { planStopsAhead } from "@/lib/planStopsAhead";
import { isPlanTerminal } from "@/lib/planTerminal";

// The saved page does not name this file. Without it, the saved route below is the whole page.
const NightCrawlMode = dynamic(() => import("@/components/plan/NightCrawlMode").catch(() => ({ default: () => null })));

class LivePlan extends Component<{ children: ReactNode; onBroken: (error: Error) => void }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  componentDidCatch(error: Error) { this.props.onBroken(error); }
  render() { return this.state.broken ? null : this.props.children; }
}

/**
 * The live plan, or this member's own copy of it while the live plan cannot be reached. The live page can
 * need a file that is not on the device, so without signal it can break before it knows that.
 */
export default function PlanLiveOrSaved({ planId, children }: { planId: string; children: ReactNode }) {
  const [broken, setBroken] = useState<{ error: Error; offline: boolean } | null>(null);
  const { copy, unreached } = usePlanCopy(planId, broken !== null);
  // A file that failed is not asked for again, so the live plan needs a new page.
  const signalIsBack = broken !== null && !broken.offline && copy === null && unreached;
  useEffect(() => { if (signalIsBack) window.location.reload(); }, [signalIsBack]);
  if (copy) return <PlanSavedCopy copy={copy} />;
  if (broken?.offline) return <PlanNeedsSignal />;
  if (broken && !signalIsBack) throw broken.error;
  return broken ? null : <LivePlan onBroken={(error) => setBroken({ error, offline: !navigator.onLine })}>{children}</LivePlan>;
}

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener("online", onChange);
  window.addEventListener("offline", onChange);
  return () => {
    window.removeEventListener("online", onChange);
    window.removeEventListener("offline", onChange);
  };
}

/** The live page broke without signal, and nobody here has a copy: a visitor, or a member who signed out in another tab. */
function PlanNeedsSignal() {
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine, () => true);
  useEffect(() => { if (online) window.location.reload(); }, [online]);
  if (online) return null;
  return (
    <Screen
      className="planDetailScreen"
      kicker="The plan"
      title="This plan needs signal"
      titleId="plan-title"
      lede={<span role="status">No copy is saved here for you. The plan opens when you are back online.</span>}
    />
  );
}

/** Check-ins and skips that this device still holds for the server. */
function useHeldActions(planId: string): ReadonlyMap<number, string> {
  const raw = useSyncExternalStore(subscribePlanMutationOutbox, () => JSON.stringify(
    listPlanMutationOutbox(planId).filter((row) => row.status === "pending").map((row) => [row.body.stopPosition, row.body.type]),
  ), () => "[]");
  return useMemo(() => new Map(JSON.parse(raw) as [number, string][]), [raw]);
}

/** Reads the copy and nothing else, so it offers only what works without signal. */
function PlanSavedCopy({ copy }: { copy: PlanCopy }) {
  const night = useMemo<PlanState>(() => ({ plan: copy.plan, context: null, stops: copy.stops, crew: [], actions: copy.actions, ending: copy.ending }), [copy]);
  const held = useHeldActions(copy.plan.id);
  const finished = isPlanTerminal(copy.plan.status) || Boolean(copy.ending);
  const visited = planVisitedRevealPositions(night);
  const stops = planStopsAhead(night, copy.stops);
  const usesPints = planUsesPintPrices(copy.drink);
  const drinkName = planDrinkName(copy.drink);
  const prices = stops.map((stop) => planStopDrinkPence({
    ...stop, selectedDrinkPriceEvidence: cleanSelectedDrinkPriceEvidence(stop.selectedDrinkPriceEvidence),
  }, copy.drink));
  const planned = prices.filter((_, index) => !stops[index]?.closure);

  useEffect(() => {
    if (!finished) markActivePlan(copy.plan.id, copy.plan.startTime, Date.now(), copy.owner);
  }, [copy.owner, copy.plan.id, copy.plan.startTime, finished]);

  return (
    <>
      <Screen
        className="planDetailScreen planSavedCopy"
        kicker="Saved copy"
        title={copy.plan.title}
        titleId="plan-title"
        lede={<span role="status">Saved on this device {formatPlanStartLabel(new Date(copy.savedAt).toISOString())}. We can&rsquo;t reach the live plan, so it may have changed since.</span>}
      />
      {finished ? null : <NightCrawlMode planId={copy.plan.id} initialState={night} savedStops={night.stops} copy={copy} />}
      <div className="planPage__grid">
        <section className="planSummary" aria-labelledby="plan-stops-title">
          <div className="planSummary__heading">
            <p className="planPage__eyebrow">Start time · {formatPlanStartLabel(copy.plan.startTime)}</p>
            <div className="planSummary__headingRow"><h2 id="plan-stops-title">The route</h2></div>
          </div>
          <PlanNightPresentation planId={copy.plan.id} memberToken="" ownerKey={`${copy.owner ?? "guest"}:copy`} revision={copy.plan.routeRevision} saved={planCopyMystery(copy)}>
            <div className="planRoute__stopsTrack">
              <ol className="planSummary__stops">
                {stops.map((stop, index) => {
                  const pence = prices[index] ?? null;
                  const waiting = visited.includes(stop.position) ? undefined : held.get(stop.position);
                  return (
                    <li key={`${stop.position}-${stop.venueId}`} style={{ "--i": index } as CSSProperties}>
                      <span className="planSummary__marker">{index + 1}</span>
                      <div className="planRoute__body">
                        <MysteryStopTitle venueId={stop.venueId} name={stop.venueName} position={stop.position} alreadyVisited={visited.includes(stop.position)} />
                        {stop.closure ? <p className="planRoute__closed"><b>{stop.closure}</b></p> : (
                          <small className="planRoute__price" data-priced={pence !== null ? "true" : undefined}>
                            {drinkName} · {pence !== null ? <b>{formatPence(pence)}</b> : NO_PRICE_YET}
                            {!usesPints && pence !== null && stop.selectedDrinkPriceEvidence ? ` · ${selectedDrinkReportDate(stop.selectedDrinkPriceEvidence)}` : null}
                          </small>
                        )}
                        {waiting ? <small className="planRoute__price">{waiting === "arrived" ? "Check-in" : "Skip"} waits for signal</small> : null}
                      </div>
                    </li>
                  );
                })}
              </ol>
              {planned.length > 0 ? (
                <p className="planRoute__total">
                  {drinkName} · {routePriceLabel(routePriceTotals(usesPints ? planned : planned.map(() => null))) ?? (planned.some((pence) => pence !== null) ? "Total unavailable" : NO_PRICES_YET)}
                </p>
              ) : null}
            </div>
          </PlanNightPresentation>
        </section>
      </div>
    </>
  );
}
