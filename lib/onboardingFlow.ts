// The first-run onboarding journey - the ONE place that names its steps, the
// questions it asks and what a reader's answer is worth.
//
// The reference is the captain's "Ideal Flow" deck (data/ in the Firstmate
// workspace, 24 Sep 2026). Four of its rules shape this file:
//   1. Each step answers one question, so a step is one entry in STEPS.
//   2. Every question says WHY it is asked, in the reader's terms, and what
//      stays private. The copy lives here, beside the answer it explains, so a
//      question can never ship without its reason.
//   3. A permission ask gets its own screen and a real reason before the system
//      prompt. The welcome screen gives it, and the area sheet holds it open.
//   4. The result is built from the answers, never a feature tour.
//
// A question is only asked when the journey USES the answer. The budget below
// decides which listed pints the result calls "within your budget", and the
// location decides which pubs are near. A "usual order" question was left out
// because the listed price on a card is the cheapest pint, and nothing the
// reader chose would change it.
//
// Storage follows lib/firstRunTour.ts: SSR-safe and silent when storage is
// blocked. The budget is in localStorage. The chosen patch and the planner
// handoff are held in sessionStorage for this tab only. BUDGET_QUESTION owns
// the disclosure for storage and transmission through onboardingPlanHref.

import { BUDGET_CHOICES, BUDGET_KEY, budgetCeiling, isBudgetChoiceId, readBudgetChoice, writeBudgetChoice, type BudgetChoiceId } from "@/lib/budgetChoice";
export { BUDGET_CHOICES, BUDGET_KEY, budgetCeiling, isBudgetChoiceId, readBudgetChoice, writeBudgetChoice, type BudgetChoiceId };
import { WALKABLE_RADIUS_KM, walkMinutesFromKm, type NearMeCard } from "@/lib/nearMeAnswer";
import { safeSessionStorage } from "@/lib/safeStorage";
import { tryGetNightArea, type NightAreaSlug } from "@/lib/nightAreas";
import { NIGHT_PATCHES } from "@/lib/nightPatches";

/**
 * The steps in the order a reader meets them. The first is the welcome screen,
 * whose id stays "london" because public/theme-init.js stores it on a first
 * native launch. Budget and companion are choices the result offers.
 */
export const ONBOARDING_STEPS = [
  "london",
  "location",
  "result",
  "budget",
  "companion",
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

export const BUDGET_QUESTION = {
  title: "What's a fair pint to you?",
  why: "We'll count nearby pubs with a pint at or below your limit.",
  privacy: "Your budget is saved on this device. When you plan a night, it goes in the planner link and to our server.",
} as const;

/** The location ask's reason. `promise` sits under the first button that asks. */
export const LOCATION_PRIMER = {
  promise: "We use your location to find pubs near you. Your coordinates are never stored or sent.",
  privacy: "We use your location to rank nearby pubs and pick an area for your plan. Your coordinates are never stored or sent.",
} as const;

const PATCH_KEY = "pubmax:onboarding:patch:v1";

export function writeOnboardingPatch(id: string | null, storage?: Storage | null): void {
  const store = storage ?? safeSessionStorage();
  if (!store) return;
  try {
    if (id) store.setItem(PATCH_KEY, id);
    else store.removeItem(PATCH_KEY);
  } catch {
    // Storage full or blocked: the patch still counts for this visit.
  }
}

/** The held patch id or `area:` identifier, never the browser's coordinates. */
export function readOnboardingPatch(storage?: Storage | null): string | null {
  const store = storage ?? safeSessionStorage();
  if (!store) return null;
  try {
    return store.getItem(PATCH_KEY);
  } catch {
    return null;
  }
}

export type PlannerHandoff = {
  nightArea?: NightAreaSlug;
  patch: { lat: number; lng: number } | null;
  budget: BudgetChoiceId | null;
};

/** Open the shared planner with the reader's choices, without a default map route. */
export function onboardingPlanHref(handoff: PlannerHandoff | null): string {
  const patch = handoff?.patch
    ? NIGHT_PATCHES.find(({ lat, lng }) => lat === handoff.patch?.lat && lng === handoff.patch?.lng)
    : null;
  const area = tryGetNightArea(handoff?.nightArea);
  const label = patch?.label ?? area?.name;
  const ceiling = handoff?.budget ? budgetCeiling(handoff.budget) : null;
  if (!label && ceiling === null) return "/plan?from=onboarding";
  const query = [
    `Pubs${label ? ` in ${label}` : ""}`,
    ...(ceiling === null ? [] : [`maximum £${ceiling} per pint`]),
  ].join(", ");
  return `/plan?${new URLSearchParams({ query, from: "onboarding" })}`;
}

/** Where the reader's answer is measured from. */
export type OnboardingOrigin =
  | { kind: "location"; lat: number; lng: number }
  | { kind: "patch"; id: string; label: string; lat: number; lng: number };

export type OnboardingResult = {
  /** The cheapest listed pint in the answer, or null when nothing is priced. */
  best: NearMeCard | null;
  /** The next cheapest after `best`, at most two. */
  others: NearMeCard[];
  /** How many priced pubs in the walk come in at or under the budget. Null when no limit. */
  withinBudget: number | null;
  /** The walk, in minutes, that count is taken over. */
  walkMinutes: number;
  /** Whether every card is inside the walk, or the answer widened. */
  widened: boolean;
};

/**
 * The result screen's content, worked out from the ranked cards. Pure so the
 * screen and its test read the same numbers. `cards` arrive cheapest first, as
 * `rankNearMe` returns them. `walkPrices` is every listed price inside the
 * walk (`pricedWithinWalk`), because the count the question promised is over
 * the pubs near the reader, not over the few cards the screen has room for.
 */
export function onboardingResult(
  cards: readonly NearMeCard[],
  budget: BudgetChoiceId | null,
  widened: boolean,
  walkPrices: readonly number[],
): OnboardingResult {
  const ceiling = budget ? budgetCeiling(budget) : null;
  return {
    best: cards[0] ?? null,
    others: cards.slice(1, 3),
    withinBudget:
      ceiling === null ? null : walkPrices.filter((price) => price <= ceiling).length,
    walkMinutes: walkMinutesFromKm(WALKABLE_RADIUS_KM),
    widened,
  };
}
