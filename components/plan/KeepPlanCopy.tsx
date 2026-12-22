"use client";

import { useEffect } from "react";

import { usePlanNightPresentation } from "@/components/plan/PlanNightPresentation";
import { planCopyOwner } from "@/components/plan/usePlanCopy";
import type { PlanState } from "@/lib/plan";
import { planReadAt, savePlanCopy } from "@/lib/planDeviceCopy";
import { parsePlanCapabilitySnapshot, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { savedPlanDrink, type PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { isPlanTerminal } from "@/lib/planTerminal";
import { safeLocalStorage } from "@/lib/safeStorage";

/**
 * Keeps this member's copy of the plan on the device while they read the live
 * one. A night with envelopes is kept only once their setting is known: a copy
 * that guessed would show a pub that the plan still hides.
 */
export default function KeepPlanCopy({ night, answer, listedPints, estimates }: {
  /** The plan with the route that is on screen. */
  night: PlanState;
  /** The server's answer behind it, which dates the copy. */
  answer: object;
  listedPints: ReadonlyMap<string, PlanStopListedPint>;
  estimates: ReadonlyMap<string, number>;
}) {
  const mystery = usePlanNightPresentation()?.value ?? null;
  const memberId = mystery?.memberId ?? null;
  const mysteryEnabled = mystery?.mysteryEnabled ?? null;
  const finished = isPlanTerminal(night.plan.status) || Boolean(night.ending);
  const { id, title, startTime, createdAt, status, routeRevision } = night.plan;
  // One string, so a render that changes nothing writes nothing.
  const kept = JSON.stringify({
    drink: savedPlanDrink(night),
    plan: { id, title, startTime, createdAt, status, routeRevision: Number(routeRevision ?? 1) },
    ending: night.ending ?? null,
    stops: night.stops.map((stop) => ({
      venueId: stop.venueId, venueName: stop.venueName, position: stop.position,
      selectedDrinkPriceEvidence: stop.selectedDrinkPriceEvidence, listedPint: listedPints.get(stop.venueId),
      estimatedPintPricePence: estimates.get(stop.venueId),
    })),
    actions: night.actions ?? [],
  });

  useEffect(() => {
    if (!finished && (memberId === null || mysteryEnabled === null)) return;
    const owner = planCopyOwner();
    const seat = parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(id));
    if (owner === undefined || !seat.token) return;
    savePlanCopy(safeLocalStorage(), {
      ...JSON.parse(kept), owner, savedAt: planReadAt(answer), canCheckIn: seat.collaborationAuthorized,
      mystery: memberId !== null && mysteryEnabled !== null ? { memberId, mysteryEnabled } : null,
    });
  }, [answer, finished, id, kept, memberId, mysteryEnabled]);

  return null;
}
