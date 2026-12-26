import { BEERS } from "@/lib/beers";
import { DRINK_MEASURES, measureNamedInDrinkText, statedDrinkMeasure } from "@/lib/drinkMeasure";
import type { DrinkCategory } from "@/lib/drinks";

export type PlanDrink = {
  drinkCategory?: DrinkCategory | null;
  /** An explicit null clears a named pint from the original request. */
  beerId?: string | null;
  zeroProof: boolean;
  drinkServing?: PlanServing | null;
};
export function planBeerById(id: unknown) {
  return typeof id === "string" ? BEERS.find((beer) => beer.id === id) : undefined;
}

export function selectedPlanBeer(drink: PlanDrink | null | undefined) {
  if (!drink?.beerId || drink.zeroProof || unmatchedPlanServing(drink)
    || (drink.drinkCategory && drink.drinkCategory !== "beer")) return undefined;
  return planBeerById(drink.beerId);
}

export const PLAN_SERVINGS = [...DRINK_MEASURES, "glass", "pitcher", "jug", "cup", "pot", "can"] as const;
export type PlanServing = (typeof PLAN_SERVINGS)[number];

export function planServing(value: unknown): PlanServing | null {
  return PLAN_SERVINGS.find((serving) => serving === value) ?? null;
}

export function requestedServing(order: string): PlanServing | null {
  const fraction = measureNamedInDrinkText(order);
  if (fraction) return fraction;
  const size = /\b\d+\s*ml\b/.exec(order);
  if (size) return statedDrinkMeasure(size[0].replace(/\s/g, "")) ?? "other";
  const unit = /\b(bottle|glass|jug|pitcher|cup|pot|can(?= of\b))\b|\b(single(?![ -]pint\b)|double|bottled|canned)\b(?! (?:pub|bar|stop|venue)\b)/.exec(order);
  if (unit?.[2] === "bottled") return "bottle";
  if (unit?.[2] === "canned") return "can";
  if (unit) return planServing(unit[1] ?? unit[2]);
  return /\bpint\b/.test(order) ? "pint" : null;
}

export function unmatchedPlanServing(drink: PlanDrink): boolean {
  return !!drink.drinkServing && (drink.drinkServing !== "pint" || (!!drink.drinkCategory && drink.drinkCategory !== "beer"));
}

export function planCommunityCategory(drink: PlanDrink | null | undefined): DrinkCategory | null {
  if (!drink || drink.zeroProof || drink.drinkServing) return null;
  const category = drink.drinkCategory;
  return category && category !== "beer" && category !== "other" ? category : null;
}
