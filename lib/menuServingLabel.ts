import { effectiveBeerServing } from "@/lib/beerPintServing";

/** The position distinguishes two published amounts without assigning a volume. */
export function columnPriceLabel(position: number): string {
  return `Price ${position} · size not stated`;
}

/** A Pint Prices table heading describes the table, not the size of each drink. */
export function menuServingLabel(
  category: string, serving: string | null, name: string | null | undefined, publisher: string | null,
): string | null {
  const size = effectiveBeerServing(category, serving, name);
  return publisher === "Pint Prices" && serving === null && size === "pint" ? "Pint (assumed)" : size;
}
