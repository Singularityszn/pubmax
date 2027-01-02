import type { DrinkCategory } from "@/lib/drinks";
import type { PourLaneId } from "@/lib/landingPourData";

const LABELS: Record<PourLaneId, string> = {
  beer: "Pints",
  guinness: "Guinness",
  cider: "Cider",
  wine: "Wine",
  prosecco: "Prosecco",
  cocktail: "Cocktails",
  gin: "Gin",
  af: "Alcohol-free",
  soft: "Soft drinks",
  coffee: "Coffee",
};

type PourFilter = { drink: DrinkCategory; sub?: string; brand?: string };

/** The map filters that open each drink. The link writer and the map both read this table. */
export const POUR_FILTERS: Record<PourLaneId, PourFilter> = {
  beer: { drink: "beer" },
  guinness: { drink: "beer", brand: "guinness" },
  cider: { drink: "beer", sub: "beer-cider" },
  wine: { drink: "wine" },
  prosecco: { drink: "wine", sub: "wine-sparkling" },
  cocktail: { drink: "cocktail" },
  gin: { drink: "gin" },
  af: { drink: "alcohol-free" },
  soft: { drink: "soft-drink" },
  coffee: { drink: "coffee" },
};

const LANE_IDS = Object.keys(POUR_FILTERS) as PourLaneId[];

/** The drink whose price limit these map filters use, or null when they have none. */
export function pourLaneFor(drink: string | null | undefined, sub = "", brand = ""): PourLaneId | null {
  const inCategory = LANE_IDS.filter((id) => POUR_FILTERS[id].drink === drink);
  const named = inCategory.find((id) => {
    const filter = POUR_FILTERS[id];
    return (filter.sub !== undefined && filter.sub === sub) || (filter.brand !== undefined && filter.brand === brand);
  });
  if (named) return named;
  // Water and tea keep their own prices, which a limit on any soft drink cannot answer.
  return drink === "soft-drink" && sub ? null : inCategory[0] ?? null;
}

/** Pint drinks share the map's `max` limit. Every other drink has `drinkMax`. */
export function usesPintLimit(lane: PourLaneId | null): boolean {
  return lane !== null && POUR_FILTERS[lane].drink === "beer";
}

export function parseDrinkMaxPence(value: string | null | undefined): number | null {
  if (!value || !/^\d{1,3}(?:\.\d{1,2})?$/.test(value)) return null;
  const pounds = Number(value);
  const pence = Math.round(pounds * 100);
  return Number.isSafeInteger(pence) && pence >= 200 && pence <= 5000 && pence % 10 === 0
    ? pence
    : null;
}

export function formatDrinkMaxPounds(pence: number): string {
  return (pence / 100).toFixed(2);
}

export function formatPourBudgetChip(lane: PourLaneId, pence: number): string {
  return `${LABELS[lane]} · £${formatDrinkMaxPounds(pence)} max`;
}

export function isDrinkBudgetCapActive(maxPence: number | null): boolean {
  return maxPence !== null;
}

/** A cap excludes only pubs with a recorded comparable price above it. */
export function filterVenuesByDrinkMax<T extends { id: string }>(
  venues: T[],
  prices: ReadonlyMap<string, number>,
  maxPence: number | null,
): T[] {
  if (maxPence === null) return venues;
  return venues.filter((venue) => {
    const price = prices.get(venue.id);
    return price === undefined || price <= maxPence;
  });
}
