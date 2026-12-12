import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";

/** Resolve a recorded beer serving without changing other drinks or named measures. */
export function beerPintServing(category: unknown, serving: unknown, label: unknown): boolean {
  if (category !== "beer" || !isComparablePintServing({ cheapestPint: label })) return false;
  if (serving == null) return true;
  if (typeof serving !== "string") return false;
  const value = serving.trim();
  return value === "" || value.toLowerCase() === "unknown" || isPintServingField(value);
}

export function effectiveBeerServing(category: unknown, serving: string | null, label: unknown): string | null {
  if (beerPintServing(category, serving, label) && (serving === null || serving.trim() === "" || serving.trim().toLowerCase() === "unknown")) return "pint";
  return serving;
}
