import { getNightArea, type NightArea } from "@/lib/nightAreas";
import { inferNightContext, type NightAreaSlug } from "@/lib/nightPlanning";
import { createPlanIntakeDraft, parseLondonInput, type PlanAccessibilityNeed, type PlanIntakeDraft } from "@/lib/planIntake";
import { ideaAccessNeeds, ideaWalkLimit, isMysteryAsk, wantsPlanIdeas, withoutMystery } from "@/lib/planIdeas";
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
  surprise?: boolean;
  ideas?: boolean;
  maxWalkMinutes?: number;
  accessibilityNeeds?: PlanAccessibilityNeed[];
};

export const EMPTY_PLAN_NIGHT: PlanNightAnswers = { area: null, groupSize: null, budgetLimitPence: null, description: "" };

/** A broad request needs a start. Keep the person's words and show the choices we understood. */
export function palNightWithoutArea(description: string): PlanNightAnswers | null {
  if (!wantsPlanIdeas(description)) return null;
  const { nightArea, groupSize, budgetLimitPence } = inferNightContext(description).context;
  if (nightArea) return null;
  return {
    area: null, groupSize, budgetLimitPence, description, ideas: true,
    surprise: isMysteryAsk(description), maxWalkMinutes: ideaWalkLimit(description), accessibilityNeeds: ideaAccessNeeds(description),
  };
}

/** The form's people and budget as planner answers. A limit needs a tier, so it takes the middle one. */
export function planNightIntake({ groupSize, budgetLimitPence, accessibilityNeeds }: PlanNightAnswers): PlanIntakeDraft {
  const draft = createPlanIntakeDraft();
  return {
    ...draft,
    answers: { ...draft.answers, groupSize, accessibilityNeeds: accessibilityNeeds ?? [], budgetLimitPence, budget: budgetLimitPence === null ? null : "standard" },
  };
}

export function planNightQuery({ surprise, ideas, maxWalkMinutes, description }: PlanNightAnswers): string {
  const ask = (surprise === false ? withoutMystery(description) : description).trim();
  return [
    surprise && !isMysteryAsk(ask) ? "Surprise me." : "",
    !surprise && (ideas || maxWalkMinutes) && !wantsPlanIdeas(ask) ? "Night ideas." : "",
    maxWalkMinutes && maxWalkMinutes !== ideaWalkLimit(ask) ? `Up to ${maxWalkMinutes} minutes walking.` : "",
    ask,
  ].filter(Boolean).join(" ");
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
