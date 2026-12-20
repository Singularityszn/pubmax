// A plan carries one drink end to end. A made plan prices a stop only in that
// drink: a pint plan by the index's listed pint, any other drink by the
// drinker-logged price saved on the stop. Anything else is "No price yet".

import { categoryLabel } from "@/lib/drinks";
import type { PlanState } from "@/lib/plan";
import type { NightContext } from "@/lib/nightPlanning";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import type { SelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";

export type PlanStopListedPint = {
  pence: number;
  sourceUrl: string | null;
  sourceLabel: string | null;
  observedAt: string | null;
};

type PlanDrink = Pick<NightContext, "drinkCategory" | "zeroProof"> | null | undefined;

export const NO_PRICE_YET = "No price yet";
export const NO_PRICES_YET = "No prices yet";

export function savedPlanDrink(state: PlanState) {
  return {
    drinkCategory: state.context?.drinkCategory ?? state.plan.drinkCategory ?? null,
    zeroProof: state.context?.zeroProof ?? false,
  };
}

export function planDrinkName(drink: PlanDrink): string {
  if (drink?.zeroProof) return "Alcohol-free";
  if (drink?.drinkCategory && drink.drinkCategory !== "beer") return categoryLabel(drink.drinkCategory);
  return "Pints";
}

export function planStopDrinkPence(
  stop: {
    selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence | null;
    listedPint?: Pick<PlanStopListedPint, "pence"> | null;
    estimatedPintPricePence?: number | null;
  },
  drink: PlanDrink,
): number | null {
  if (!drink || planUsesPintPrices(drink)) return stop.listedPint?.pence ?? stop.estimatedPintPricePence ?? null;
  const evidence = stop.selectedDrinkPriceEvidence;
  return evidence && !drink.zeroProof && drink.drinkCategory !== "other" && evidence.category === drink.drinkCategory ? evidence.pence : null;
}
