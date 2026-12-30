"use client";

import dynamic from "next/dynamic";
import { useState, type ComponentType, type ReactNode } from "react";

import { probeWebGl2 } from "@/components/map/canvas/webgl";
import { loadPlanRouteMapCanvas } from "@/components/plan/loadPlanRouteMapCanvas";

/**
 * A lazy part that draws at once when its code is already here. `dynamic` alone
 * shows its placeholder first even then, and React holds the next reveal for
 * 300 ms after any placeholder.
 */
function resultPart<Props extends object>(load: () => Promise<{ default: ComponentType<Props> }>, { loading = () => null, failed }: { loading?: () => ReactNode; failed?: ComponentType<Props> } = {}) {
  let ready: ComponentType<Props> | null = null;
  const warm = async () => {
    const part = await load();
    ready = part.default;
    return part;
  };
  // `failed` stands in for this drawing only, so it is never kept as the ready part.
  const Lazy = dynamic(() => failed ? warm().catch(() => ({ default: failed })) : warm(), { ssr: false, loading });
  function ResultPart(props: Props) {
    // Chosen once, so a part never remounts when its code lands.
    const [Part] = useState<ComponentType<Props>>(() => ready ?? Lazy);
    return <Part {...props} />;
  }
  return { Part: ResultPart, warm };
}

const stopList = resultPart(() => import("@/components/plan/PlanStopList"), { loading: () => <div className="planStops__placeholder" aria-hidden="true" /> });
const cultureOpener = resultPart(() => import("@/components/plan/PlanCultureOpener"));
const tuneSheet = resultPart(() => import("@/components/plan/PlanTuneSheet"));
const budgetLedger = resultPart(() => import("@/components/plan/PlanBudgetLedger"));
const routeMiniMap = resultPart(() => import("@/components/plan/PlanRouteMiniMap"), { failed: () => null });

export const PlanStopList = stopList.Part;
export const PlanCultureOpener = cultureOpener.Part;
export const PlanTuneSheet = tuneSheet.Part;
export const PlanBudgetLedger = budgetLedger.Part;
export const PlanRouteMiniMap = routeMiniMap.Part;

/** How long a finished answer waits for the stop list's code before it shows without it. */
const STOP_LIST_WAIT_MS = 600;

/** Downloads the result screen before its answer is here. Settles when the pubs can be drawn, or when the wait is up. */
export function warmPlanResult(): Promise<unknown> {
  if (probeWebGl2().hasContext) void loadPlanRouteMapCanvas().catch(() => undefined);
  // A part that fails or is late here is asked for again when it renders.
  const [stops] = [stopList, cultureOpener, tuneSheet, budgetLedger, routeMiniMap]
    .map((part) => part.warm().catch(() => undefined));
  return Promise.race([stops, new Promise((resolve) => setTimeout(resolve, STOP_LIST_WAIT_MS))]);
}
