import {
  inferNightContext,
  type ContextReason,
  type NightContext,
} from "@/lib/nightPlanning";
import { formatGbp } from "@/lib/formatGbp";
import { focusForArea } from "@/lib/nightAreaFocus";
import { PLAN_TIME_WINDOWS } from "@/lib/planIntake";
import type { ParsedPlanGenerationIntake } from "@/lib/planGenerationIntake";
import { DEFAULT_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { getNightArea, type NightArea } from "@/lib/nightAreas";
import { CITIES, type CityId } from "@/lib/cities";
import { planCityHasAreas } from "@/lib/planDestinationCity";

type PlanContextSource = "query" | "context" | "intake" | "default";
export type ReconciledPlanContext = {
  context: NightContext;
  confidence: number;
  reasons: ContextReason[];
  fieldSources: Partial<Record<keyof NightContext, PlanContextSource>>;
};

type AreaGenerationError = {
  error: string;
  code: "NIGHT_AREA_REQUIRED" | "NIGHT_AREA_CITY_MISMATCH";
};

export function nightAreaCityMismatchMessage(area: Pick<NightArea, "name" | "cityId">, cityId: CityId): string {
  const cityName = CITIES[cityId].displayName;
  return planCityHasAreas(cityId)
    ? `We only know ${area.name} in ${CITIES[area.cityId].displayName}, not ${cityName}. Pick a ${cityName} area.`
    : `We only know ${area.name} in ${CITIES[area.cityId].displayName}, not ${cityName}. Add pubs by name.`;
}

export function discardForeignInferredArea(reconciled: ReconciledPlanContext, cityId: CityId) {
  const { context, fieldSources } = reconciled;
  const inferredArea = context.nightArea && fieldSources.nightArea === "query"
    ? getNightArea(context.nightArea)
    : null;
  if (!inferredArea || inferredArea.cityId === cityId) {
    return { error: "Choose an area.", code: "NIGHT_AREA_REQUIRED" } satisfies AreaGenerationError;
  }
  context.nightArea = null;
  return {
    error: nightAreaCityMismatchMessage(inferredArea, cityId),
    code: "NIGHT_AREA_CITY_MISMATCH",
  } satisfies AreaGenerationError;
}

function intakePatch(intake: ParsedPlanGenerationIntake): Partial<NightContext> {
  const skipped = new Set(intake.handoff.skipped);
  const time = intake.handoff.timeWindow
    ? PLAN_TIME_WINDOWS.find((option) => option.id === intake.handoff.timeWindow?.id)
    : null;
  return {
    ...(!skipped.has("area") && intake.exactNightArea ? { nightArea: intake.exactNightArea } : {}),
    ...(!skipped.has("time-window") && time ? { daypart: time.daypart } : {}),
    ...(!skipped.has("group-size") && intake.handoff.groupSize !== null
      ? { groupSize: intake.handoff.groupSize }
      : {}),
    ...(intake.handoff.stopCount !== undefined ? { stopCount: intake.handoff.stopCount } : {}),
    ...(!skipped.has("budget") && intake.handoff.budget ? {
      budget: intake.handoff.budget.tier,
      budgetLimitPence: intake.handoff.budget.limitPence,
    } : {}),
    ...(!skipped.has("accessibility")
      ? { accessibility: [...intake.handoff.accessibilityNeeds] }
      : {}),
  };
}

function intakeReason(field: keyof NightContext, intake: ParsedPlanGenerationIntake): ContextReason {
  const evidence = field === "nightArea"
    ? intake.handoff.area?.id ?? "selected patch"
    : field === "daypart"
      ? intake.handoff.timeWindow?.id ?? "selected time"
      : field === "groupSize"
        ? String(intake.handoff.groupSize)
        : field === "stopCount"
          ? String(intake.handoff.stopCount ?? DEFAULT_PLAN_STOP_COUNT)
          : field === "budgetLimitPence"
          ? intake.handoff.budget?.limitPence === null
            ? "no explicit ceiling"
            : formatGbp((intake.handoff.budget?.limitPence ?? 0) / 100)
          : field === "budget"
            ? intake.handoff.budget?.tier ?? "selected budget"
            : intake.handoff.accessibilityNeeds.join(", ") || "no access needs";
  return { field, evidence, explanation: "Applied from the completed Plan intake." };
}

function applyAreaFocus(
  context: NightContext,
  fieldSources: ReconciledPlanContext["fieldSources"],
  inferred: ReturnType<typeof inferNightContext>,
): void {
  const queryNamedArea = inferred.reasons.some((reason) => reason.field === "nightArea");
  const source = queryNamedArea ? "query" : fieldSources.areaFocus;
  const focus = focusForArea(context.nightArea, queryNamedArea ? inferred.context.areaFocus : context.areaFocus);
  delete context.areaFocus;
  delete fieldSources.areaFocus;
  if (!focus) return;
  context.areaFocus = focus;
  fieldSources.areaFocus = source;
}

/** Reconcile fields by authority and preserve an auditable source per field. */
export function reconcilePlanContext(
  query: string,
  explicit: Partial<NightContext> | null,
  intake: ParsedPlanGenerationIntake | null,
  now: Date,
  planStartIso?: string,
): ReconciledPlanContext {
  const inferred = inferNightContext(query, now);
  const contextPatch = explicit ?? {};
  const authoritative = intake ? intakePatch(intake) : {};
  const context: NightContext = { ...inferred.context, ...contextPatch, ...authoritative };
  if (explicit?.drinkCategory !== undefined && explicit.drinkCategory !== inferred.context.drinkCategory
    && explicit.drinkServing === undefined) delete context.drinkServing;
  const fieldSources: ReconciledPlanContext["fieldSources"] = {};
  for (const field of Object.keys(context) as (keyof NightContext)[]) {
    fieldSources[field] = Object.hasOwn(authoritative, field)
      ? "intake"
      : Object.hasOwn(contextPatch, field)
        ? "context"
        : inferred.reasons.some((reason) => reason.field === field)
          ? "query"
          : "default";
  }
  applyAreaFocus(context, fieldSources, inferred);
  if (fieldSources.daypart === "default" && planStartIso) {
    // The validated displayed schedule affects only the fallback, never query interpretation.
    context.daypart = inferNightContext("", new Date(planStartIso)).context.daypart;
  }
  const reasons = inferred.reasons.filter((reason) => fieldSources[reason.field] === "query");
  for (const field of Object.keys(contextPatch) as (keyof NightContext)[]) {
    if (fieldSources[field] === "context") {
      reasons.push({ field, evidence: "explicit context", explanation: "Applied from the explicit Night Context correction." });
    }
  }
  for (const field of Object.keys(authoritative) as (keyof NightContext)[]) {
    if (fieldSources[field] === "intake") reasons.push(intakeReason(field, intake!));
  }
  const confidence = Object.keys(authoritative).length > 0
    ? Math.max(inferred.confidence, 0.9)
    : Object.keys(contextPatch).length > 0
      ? Math.max(inferred.confidence, 0.82)
      : inferred.confidence;
  return { context, confidence, reasons, fieldSources };
}
