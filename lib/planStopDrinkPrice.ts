// A plan carries one drink end to end. A made plan prices a stop only in that
// drink: a pint plan by the index's listed pint, any other drink by the
// drinker-logged price saved on the stop. Anything else is "No price yet".

import { planCommunityCategory, selectedPlanBeer, type PlanDrink } from "@/lib/planDrinkServing";
import { categoryLabel } from "@/lib/drinks";
import type { PlanState } from "@/lib/plan";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import type { SelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";

export type PlanStopListedPint = {
  beerId?: string;
  pence: number;
  sourceUrl: string | null;
  sourceLabel: string | null;
  observedAt: string | null;
};

export const NO_PRICE_YET = "No price yet";
export const NO_PRICES_YET = "No prices yet";

export function savedPlanDrink(state: PlanState): PlanDrink {
  return {
    drinkCategory: state.context?.drinkCategory ?? state.plan.drinkCategory ?? null,
    zeroProof: state.context?.zeroProof ?? false,
    ...(state.context?.beerId ? { beerId: state.context.beerId } : {}),
    ...(state.context?.drinkServing ? { drinkServing: state.context.drinkServing } : {}),
  };
}

export function planDrinkName(drink: PlanDrink | null | undefined): string {
  if (drink?.drinkServing && !planUsesPintPrices(drink)) {
    const name = drink.zeroProof ? "Alcohol-free" : drink.drinkCategory ? categoryLabel(drink.drinkCategory) : "Drinks";
    return drink.drinkServing === "other" ? name : `${name} · ${drink.drinkServing}`;
  }
  if (drink?.zeroProof) return "Alcohol-free";
  if (drink?.drinkCategory && drink.drinkCategory !== "beer") return categoryLabel(drink.drinkCategory);
  return selectedPlanBeer(drink)?.label ?? "Pints";
}

export function planStopDrinkPence(
  stop: {
    selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence | null;
    listedPint?: Pick<PlanStopListedPint, "pence" | "beerId"> | null;
    estimatedPintPricePence?: number | null;
  },
  drink: PlanDrink | null | undefined,
): number | null {
  const beer = selectedPlanBeer(drink);
  if (beer) return stop.listedPint?.beerId === beer.id ? stop.listedPint.pence : null;
  if (!drink || planUsesPintPrices(drink)) return stop.listedPint?.pence ?? stop.estimatedPintPricePence ?? null;
  const evidence = stop.selectedDrinkPriceEvidence;
  return evidence && evidence.category === planCommunityCategory(drink) ? evidence.pence : null;
}
