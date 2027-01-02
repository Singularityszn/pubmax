// Loaded only when this browser has a Plan or a night to look at (useMapNight.ts).

import type { MapNight } from "@/components/map/useMapNight";
import { isPlanActiveNow, msUntilActivePlanEdge, type ActivePlanRef } from "@/lib/activePlan";
import { DAY_MS } from "@/lib/dayMs";
import { readLiveLocationNight } from "@/lib/liveLocationNight";
import { planLiveLocationEndsAtMs } from "@/lib/planLiveLocation";

/** What the stored plan and the last night opened say now. */
function findNight(plan: ActivePlanRef | null, pointer: string, tapped: boolean, now: number): MapNight | null {
  const named = readLiveLocationNight(pointer);
  const endsAt = plan && isPlanActiveNow(plan, now) ? planLiveLocationEndsAtMs(plan.startTime) : null;
  const on = plan && endsAt !== null && endsAt > now
    ? { planId: plan.id, via: "plan" as const, endsAt: new Date(endsAt).toISOString() }
    : null;
  const night = tapped ? named ?? on : on ?? named;
  return night && { ...night, back: night.via === "plan" && night.planId === on?.planId };
}

/** Gives the night now, or when a Plan on a map left open starts. */
export function watchMapNight(plan: ActivePlanRef | null, pointer: string, tapped: boolean, give: (night: MapNight) => void): () => void {
  let timer: number | undefined;
  const look = () => {
    const now = Date.now();
    const night = findNight(plan, pointer, tapped, now);
    if (night) return give(night);
    const opensIn = msUntilActivePlanEdge(plan, now);
    if (opensIn !== null && opensIn <= DAY_MS) timer = window.setTimeout(look, opensIn);
  };
  look();
  return () => window.clearTimeout(timer);
}
