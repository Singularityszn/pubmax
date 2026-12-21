import { listedBeerPintRow } from "@/lib/beerPintServing";

// An eligible label can state the measure even if the menu has no size column.
// The shared pin rule rejects conflicting volumes, fractions and packages first.
const PINT_IN_LABEL = /\b(?:1?pt|pint|568\s*ml|56\.8\s*cl|0\.568\s*l|20\s*(?:fl\.?\s*)?oz)\b/i;

export function statedPintSize(value: string): boolean {
  return /^(?:pint|(?:1\s*)?pt|568\s*ml)$/i.test(value.trim());
}

export function beerPintEvidence(serving: string | null | undefined, label: string): "stated" | "inferred" | null {
  if (!listedBeerPintRow({ category: "beer", servingSize: serving, drinkLabel: label })) return null;
  return (serving && statedPintSize(serving)) || PINT_IN_LABEL.test(label) ? "stated" : "inferred";
}
