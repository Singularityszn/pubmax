import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { drinkCategoriesInText } from "@/lib/drinkCategoryFromText";

function abbreviatedPint(value: string): boolean {
  return /^(?:1\s*)?pt$/i.test(value.trim());
}

/** Resolve a recorded beer serving without changing other drinks or named measures. */
export function beerPintServing(category: unknown, serving: unknown, label: unknown): boolean {
  if (category !== "beer" || !isComparablePintServing({ cheapestPint: label })) return false;
  const namedCategories = typeof label === "string" ? drinkCategoriesInText(label) : new Set<string>();
  if (namedCategories.size > 0 && (!namedCategories.has("beer")
    || [...namedCategories].some((named) => named !== "beer" && named !== "coffee"))) return false;
  if (serving == null) return true;
  if (typeof serving !== "string") return false;
  const value = serving.trim();
  return value === "" || value.toLowerCase() === "unknown" || abbreviatedPint(value) || isPintServingField(value);
}

export function effectiveBeerServing(category: unknown, serving: string | null, label: unknown): string | null {
  if (beerPintServing(category, serving, label) && (serving === null || serving.trim() === ""
    || serving.trim().toLowerCase() === "unknown" || abbreviatedPint(serving))) return "pint";
  return serving;
}
