import { findBrand } from "@/lib/drinkBrands";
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

// A map filter alone is not a request to log a pint. Explicit servings,
// including incomplete ones, must never turn into a pint by inference.
export function pintDropBeerFromSearch(params: URLSearchParams, venueId: string): PintDropServing | null {
  if (params.get("log") !== "1" || params.get("sel") !== venueId) return null;
  if (params.has(DRINK) || params.has(LABEL) || params.has("price")) return null;
  const measures = params.getAll(MEASURE);
  const measure = measures.length === 0 ? "pint" : statedDrinkMeasure(measures[0] ?? null);
  if (measures.length > 1 || (measure !== "pint" && measure !== "half")) return null;
  if (params.getAll("drink").some((category) => category !== "beer")) return null;
  const brands = params.getAll("brand");
  if (brands.length !== 1 || params.getAll("sel").length !== 1 || params.getAll("log").length !== 1) return null;
  const match = findBrand(brands[0] ?? "");
  return match?.category === "beer" ? { drink: match.brand.label, measure, measureLabel: "" } : null;
}
