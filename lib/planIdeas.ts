import type { PlanAccessibilityNeed } from "@/lib/planIntake";

export const PLAN_IDEA_LABELS = {
  darts: "A game of darts",
  pool: "A game of pool",
  garden: "A beer garden",
  stories: "A pub with a story",
  sports: "A sports pub",
  value: "A round on a budget",
  catchUp: "A catch-up",
  gallery: "Art and museums",
  sights: "Local sights",
  river: "A riverside walk",
  market: "A market wander",
} as const;

export type PlanIdeaKind = keyof typeof PLAN_IDEA_LABELS;
export type PlanIdea = {
  kind: PlanIdeaKind;
  position: number;
  foodPosition?: number;
  menuWarning?: string;
  straightLine: boolean;
  walkMinutes: number;
  legMinutes: (number | null)[];
  walkLimit?: number;
  pricePence: number | null;
  access: PlanAccessibilityNeed[];
};

const MYSTERY = /\b(?:surprise (?:me|us)|mystery (?:night|date|crawl|tour))\b/i;

export function isMysteryAsk(query: string): boolean {
  return MYSTERY.test(query) && !/\b(?:no|not(?: a)?|don['’]t|do not|without(?: a)?) (?:mystery|surprise)\b/i.test(query);
}

/** Keep the original description in the form when the organiser leaves mystery mode. */
export function withoutMystery(query: string): string {
  return isMysteryAsk(query) ? query.replace(new RegExp(MYSTERY.source, "gi"), "Night ideas") : query;
}

export function wantsPlanIdeas(query: string): boolean {
  return isMysteryAsk(query)
    || /\b(?:night (?:out )?ideas|different nights|ideas for (?:a |our )?night|somewhere fun|something (?:fun |active )?to do|pub games|games night|(?:play|a game of) (?:pool|darts))\b/i.test(query)
    || /\b(?:\d+(?:\s*(?:quid|pounds?))? adventure|adventure for £\d+|(?:active|spontaneous) night)\b/i.test(query);
}

export function ideaWalkLimit(query: string): number | undefined {
  const limits: number[] = [];
  for (const match of query.matchAll(/\b(?:(under|less than) )?(\d{1,3})[ -]*(?:minutes?|mins?)[ -]*(?:of )?(?:walk(?:ing|s)?|between (?:pubs|stops))\b|\b(?:walk(?:ing)? (?:for )?(?:up to |(under |less than )|at most |no more than )?|within )(\d{1,3})[ -]*(?:minutes?|mins?)\b/gi)) {
    const minutes = Number(match[2] ?? match[4]);
    limits.push(Math.max(0, minutes - Number(Boolean(match[1] || match[3]))));
  }
  if (/\bshort walks?\b/i.test(query)) limits.push(15);
  return limits.length ? Math.min(...limits) : undefined;
}

export function ideaAccessNeeds(query: string): PlanAccessibilityNeed[] {
  const needs: PlanAccessibilityNeed[] = [];
  if (/\b(?:wheelchair|step[- ]free)\b/i.test(query)) needs.push("step-free");
  if (/\b(?:accessible|disabled) (?:loo|toilet|wc)s?\b/i.test(query)) needs.push("accessible-toilet");
  if (/\b(?:need (?:a )?seats?|seating|seats? required)\b/i.test(query)) needs.push("seating");
  if (/\b(?:low[- ]noise|quieter spaces?)\b/i.test(query)) needs.push("low-noise");
  return needs;
}
