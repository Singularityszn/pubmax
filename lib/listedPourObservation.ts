// Map code imports this file. The rules that choose a price stay in landingNonBeerEligibility, off the page.
export type ListedPourObservation = {
  pricePence: number;
  drink: string;
  servingSize: string | null;
  sourceUrl: string;
  observedAt: string;
};

export function listedPourDrinkLabel(row: Pick<ListedPourObservation, "drink" | "servingSize">): string {
  return row.servingSize && row.servingSize !== "Not stated" && !row.drink.toLowerCase().includes(row.servingSize.toLowerCase())
    ? `${row.drink}, ${row.servingSize}` : row.drink;
}
