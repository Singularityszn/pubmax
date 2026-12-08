import type { Json } from "@/types/database";

import { cleanNightContext, cleanPlanEditDetails, type NightContext, type PlanEditDetails } from "@/lib/nightPlanning";
import type { PlanDTO, PlanState } from "@/lib/plan";

function storedPlanEditDetails(value: unknown): PlanEditDetails | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return cleanPlanEditDetails((value as Record<string, unknown>).__planEdit);
}

export function storedNightContext(value: unknown): NightContext | null {
  return cleanNightContext(value);
}

export function planWithStoredDetails(plan: PlanDTO, rawContext: unknown): PlanDTO {
  const details = storedPlanEditDetails(rawContext);
  return details ? { ...plan, title: details.title, startTime: details.startTime, note: details.note, drinkCategory: details.drinkCategory } : plan;
}

export function planEditDetailsFromState(state: PlanState | null): PlanEditDetails | null {
  if (!state || (state.plan.note === undefined && state.plan.drinkCategory === undefined)) return null;
  return cleanPlanEditDetails({
    title: state.plan.title,
    startTime: state.plan.startTime,
    note: state.plan.note ?? null,
    drinkCategory: state.plan.drinkCategory ?? null,
  });
}

export function contextWithPlanDetails(context: NightContext | null, details: PlanEditDetails): Json {
  return { ...(context ?? {}), __planEdit: details } as Json;
}
