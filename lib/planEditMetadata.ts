import type { Json } from "@/types/database";

import { cleanNightContext, cleanPlanEditDetails, type NightContext, type PlanEditDetails } from "@/lib/nightPlanning";
import type { PlanDTO } from "@/lib/plan";

function storedPlanEditDetails(value: unknown): PlanEditDetails | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return cleanPlanEditDetails((value as Record<string, unknown>).__planEdit);
}

export function storedNightContext(value: unknown): NightContext | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as NightContext : null;
}

export function planWithStoredDetails(plan: PlanDTO, rawContext: unknown): PlanDTO {
  if (!rawContext || typeof rawContext !== "object" || Array.isArray(rawContext)) return plan;
  const context = rawContext as Record<string, unknown>;
  const legacyDetails = storedPlanEditDetails(context);
  if (legacyDetails) {
    return {
      ...plan,
      title: legacyDetails.title,
      startTime: legacyDetails.startTime,
      note: legacyDetails.note,
      drinkCategory: legacyDetails.drinkCategory,
    };
  }
  return {
    ...plan,
    ...(typeof context.note === "string" || context.note === null ? { note: context.note } : {}),
    ...(typeof context.drinkCategory === "string" || context.drinkCategory === null
      ? { drinkCategory: context.drinkCategory as PlanDTO["drinkCategory"] }
      : {}),
  };
}

export function contextWithPlanDetails(context: unknown, details: PlanEditDetails): Json | null {
  const fullContext = cleanNightContext(context);
  if (!fullContext) return null;
  const storedContext = { ...fullContext } as NightContext & { __planEdit?: unknown };
  delete storedContext.__planEdit;
  return {
    ...storedContext,
    ...(details.note !== undefined ? { note: details.note } : {}),
    ...(details.drinkCategory !== undefined ? { drinkCategory: details.drinkCategory } : {}),
  } as Json;
}
