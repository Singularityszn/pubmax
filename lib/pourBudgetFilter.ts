import type { PourLaneId } from "@/lib/landingPourData";

export type NonBeerLane = Exclude<PourLaneId, "beer">;

const LABELS: Record<PourLaneId, string> = {
  beer: "Pints",
  wine: "Wine",
  cocktail: "Cocktails",
  af: "Alcohol-free",
  coffee: "Coffee",
};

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
