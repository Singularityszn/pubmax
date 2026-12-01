import {
  cleanDrinkMeasureLabel,
  statedDrinkMeasure,
  type DrinkMeasure,
} from "@/lib/drinkMeasure";
import { cleanPintDropText } from "@/lib/pintDropShared";

export type PintDropServing = {
  drink: string;
  measure: DrinkMeasure;
  measureLabel: string;
};

const DRINK = "logDrink";
const MEASURE = "logMeasure";
const LABEL = "logMeasureLabel";
export const PINT_DROP_SERVING_PARAMS = [DRINK, MEASURE, LABEL] as const;

export function pintDropServingSearch({ drink, measure, measureLabel }: PintDropServing): string {
  const params = new URLSearchParams({ [DRINK]: drink, [MEASURE]: measure });
  if (measure === "other" && measureLabel) params.set(LABEL, measureLabel);
  return params.toString();
}

export function pintDropServingFromSearch(params: URLSearchParams, venueId: string): PintDropServing | null {
  if (params.get("log") !== "1" || params.get("sel") !== venueId) return null;
  const drink = cleanPintDropText(params.get(DRINK), 60);
  const measure = statedDrinkMeasure(params.get(MEASURE));
  if (!drink || !measure) return null;
  return {
    drink,
    measure,
    measureLabel: measure === "other" ? cleanDrinkMeasureLabel(params.get(LABEL)) : "",
  };
}
