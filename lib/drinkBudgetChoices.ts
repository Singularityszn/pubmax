import { formatMoneyPence, type PriceCurrency } from "@/lib/formatGbp";
import type { PourLaneId } from "@/lib/landingPourData";

/** The limits the Price per drink sheet offers, in pence, by what is being drunk. */
const CHOICES: Record<PourLaneId, readonly number[]> = {
  beer: [500, 550, 600, 650, 700, 750, 800],
  guinness: [500, 550, 600, 650, 700, 750, 800],
  cider: [300, 400, 500, 600, 700, 800],
  wine: [600, 700, 800, 900, 1000, 1200],
  prosecco: [400, 500, 600, 700, 800, 1000],
  cocktail: [800, 900, 1000, 1100, 1200, 1300],
  gin: [300, 400, 500, 600, 700, 800],
  af: [300, 400, 500, 600, 700],
  soft: [200, 250, 300, 350, 400, 500],
  coffee: [300, 350, 400, 450, 500],
};

/** The offered limits, with a limit from a link or the dial kept as its own row. */
export function drinkBudgetChoices(lane: PourLaneId, activePence: number | null): number[] {
  const offered = CHOICES[lane];
  if (activePence === null || offered.includes(activePence)) return [...offered];
  return [...offered, activePence].sort((a, b) => a - b);
}

export function budgetLabel(limit: number | null, currency: PriceCurrency = "GBP"): string {
  return limit === null ? "Any price" : `Up to ${formatMoneyPence(limit, currency)}`;
}
