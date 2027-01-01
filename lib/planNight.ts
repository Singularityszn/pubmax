import { getNightArea, type NightArea } from "@/lib/nightAreas";
import type { NightAreaSlug } from "@/lib/nightPlanning";
import { createPlanIntakeDraft, parseLondonInput, type PlanIntakeDraft } from "@/lib/planIntake";
import { planStartLabel } from "@/lib/planWhen";

export const PLAN_NIGHT_MAX_PEOPLE = 30;
const MIN_BUDGET_POUNDS = 5;
const MAX_BUDGET_POUNDS = 500;
export const PLAN_NIGHT_BUDGET_HINT = `Enter £${MIN_BUDGET_POUNDS} to £${MAX_BUDGET_POUNDS}.`;

/** What the "Plan a night" form knows. Null means the reader has not said. */
export type PlanNightAnswers = {
  area: NightAreaSlug | null;
  groupSize: number | null;
  budgetLimitPence: number | null;
  description: string;
};

export const EMPTY_PLAN_NIGHT: PlanNightAnswers = { area: null, groupSize: null, budgetLimitPence: null, description: "" };

/** The form's people and budget as planner answers. A limit needs a tier, so it takes the middle one. */
export function planNightIntake({ groupSize, budgetLimitPence }: PlanNightAnswers): PlanIntakeDraft {
  const draft = createPlanIntakeDraft();
  return {
    ...draft,
    answers: { ...draft.answers, groupSize, budgetLimitPence, budget: budgetLimitPence === null ? null : "standard" },
  };
}

/** The form's answers, read back from a saved draft. */
export function savedPlanNight({ answers }: PlanIntakeDraft, area: NightAreaSlug | null | undefined, description: string): PlanNightAnswers {
  return { area: area ?? null, groupSize: answers.groupSize, budgetLimitPence: answers.budgetLimitPence, description };
}

/** A new tab gets only the saved answers. Other forms settle a step or save a stop count, so without those the answers are this form's. */
export function isPlanNightIntake({ answers, settledSteps }: PlanIntakeDraft, area: NightAreaSlug | null | undefined): boolean {
  return settledSteps.length === 0 && answers.stopCount === undefined
    && Boolean(area || answers.groupSize || answers.budgetLimitPence);
}

/** Pence from the budget field. Null when empty, undefined when it is not an amount a plan can use. */
export function planNightBudgetPence(value: string): number | null | undefined {
  if (!value.trim()) return null;
  const pounds = Number(value);
  return Number.isFinite(pounds) && pounds >= MIN_BUDGET_POUNDS && pounds <= MAX_BUDGET_POUNDS ? Math.round(pounds * 100) : undefined;
}

export function planNightWhen(startInput: string, now = new Date()): string | null {
  return planStartLabel(startInput, now)?.replace(",", " at") ?? null;
}

/** "Saturday in Soho", or "Saturday at The Harp" when the area is not known. */
export function planNightTitle(startInput: string, area: NightAreaSlug | null | undefined, pubName: string | undefined): string | null {
  const parts = parseLondonInput(startInput);
  const place = area ? `in ${getNightArea(area).name}` : pubName ? `at ${pubName}` : null;
  if (!parts || !place) return null;
  const day = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });
  return `${day} ${place}`.slice(0, 80).trimEnd();
}

export type PlanNightArea = Pick<NightArea, "slug" | "name">;
