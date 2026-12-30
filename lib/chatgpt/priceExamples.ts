import { beerPintServing } from "@/lib/beerPintServing";
import { genuineTeaListing } from "@/lib/genuineTea";

export const PRICE_EXAMPLE_LIMIT = 3;

// Apply after matching and ranking, before serialising either MCP representation.
// Preserve serving, date and status on the original rows. Never trim a cached menu.
export function menuExamples<T extends { drink: string; category?: string; measure?: string | null }>(rows: T[]) {
  if (rows.length <= PRICE_EXAMPLE_LIMIT) return rows;
  const examples = new Set<T>();
  const pint = rows.find(row => beerPintServing(row.category, row.measure, row.drink));
  const tea = rows.find(row => genuineTeaListing({
    category: row.category ?? "", drinkLabel: row.drink, servingSize: row.measure,
  }));
  const coffee = rows.find(row => row.category === "coffee");
  for (const row of [pint, tea, coffee]) if (row) examples.add(row);
  for (const row of rows) {
    if (examples.size === PRICE_EXAMPLE_LIMIT) break;
    examples.add(row);
  }
  return [...examples];
}
