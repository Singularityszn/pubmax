import type { DrinkCategory } from "@/lib/drinks";
import type { CategoryPriceIndexStatus, MapExperienceLens } from "@/lib/mapExperienceLens";

export type DrinkListPrice = {
  rankGbp: number | null;
  figure: string | null;
  bandGbp: number | null;
  observed: boolean;
  anchor?: unknown;
};

export type DrinkListOptions = {
  maxDrinkPence: number | null;
  noun: string;
  status: CategoryPriceIndexStatus;
};

/** The selected lanes whose lists must show only prices for that drink. */
export function usesDrinkPriceList(lane: DrinkCategory, experience: MapExperienceLens, maxDrinkPence: number | null = null): boolean {
  return experience === "all" && ((lane === "beer" && maxDrinkPence !== null) || lane === "wine" || lane === "cocktail" || lane === "coffee" || lane === "alcohol-free");
}

export function drinkListOptionsFor(
  lane: DrinkCategory,
  experience: MapExperienceLens,
  maxDrinkPence: number | null,
  noun: string | null,
  status: DrinkListOptions["status"],
): DrinkListOptions | undefined {
  if (!usesDrinkPriceList(lane, experience, maxDrinkPence)) return undefined;
  const laneNoun = lane === "beer" ? "pint" : lane === "alcohol-free" ? "alcohol-free drink" : lane;
  return { maxDrinkPence, noun: noun ?? laneNoun, status };
}

/** A drink row needs a comparable price, or an unobserved non-anchor figure. */
export function hasDrinkListPrice(price: DrinkListPrice | null | undefined, hasDrinkLens: boolean): boolean {
  return price?.rankGbp != null || (!hasDrinkLens && price?.figure != null && !price.observed && !price.anchor && price.bandGbp != null);
}
