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
  return experience === "all" && (((lane === "beer" || lane === "gin" || lane === "soft-drink") && maxDrinkPence !== null) || lane === "wine" || lane === "cocktail" || lane === "coffee" || lane === "alcohol-free");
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

type BasePubPriceRow = {
  rankGbp?: number | null;
  pub: { estimate?: { priceGbp: number }; mapEstimateLabel?: string };
};

/** The UK layer's pubs in a capped pint list: the figure on the pin, a pint price or an estimate, fits the cap. */
export function basePubsWithinPintCap<Row extends BasePubPriceRow>(rows: readonly Row[], maxPintPence: number): Row[] {
  return rows.filter(({ rankGbp, pub }) => {
    const figure = rankGbp ?? (pub.mapEstimateLabel ? pub.estimate?.priceGbp : null);
    return figure != null && Math.round(figure * 100) <= maxPintPence;
  });
}
