import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { headlineDrink } from "@/lib/headlineDrink";
import { drinkCategoriesInText } from "@/lib/drinkCategoryFromText";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";

// Beer names that the drink keywords also read as a cocktail, a whisky or a wine.
const BEER_STYLE_WORDS = /\b(?:sour|rye|white|red)\b/gi;

function abbreviatedPint(value: string): boolean {
  return /^(?:1\s*)?pt$/i.test(value.trim());
}

// Bundle builds classify the same few thousand labels for every pub.
const BEER_LABEL_CACHE_LIMIT = 10_000;
const beerLabelCache = new Map<string, boolean>();

function beerLabel(label: string): boolean {
  const cached = beerLabelCache.get(label);
  if (cached !== undefined) return cached;
  if (beerLabelCache.size >= BEER_LABEL_CACHE_LIMIT) beerLabelCache.clear();
  const result = readBeerLabel(label);
  beerLabelCache.set(label, result);
  return result;
}

function readBeerLabel(label: string): boolean {
  if (isNonAlcoholicDrink(label)) return false;
  if (label.trim() && !headlineDrink(label) && !isPintServingField(label)) return false;
  const namedCategories = drinkCategoriesInText(label.replace(BEER_STYLE_WORDS, " "));
  return namedCategories.size === 0 || (namedCategories.has("beer")
    && [...namedCategories].every((named) => named === "beer" || named === "coffee"));
}

/** Resolve a recorded beer serving without changing other drinks or named measures. */
export function beerPintServing(category: unknown, serving: unknown, label: unknown, allowLegacyUnlabelled = false): boolean {
  const unnamed = label == null || (typeof label === "string" && !label.trim());
  const unrecorded = serving == null || (typeof serving === "string" && (!serving.trim() || serving.trim().toLowerCase() === "unknown"));
  if (unnamed && unrecorded) return allowLegacyUnlabelled && serving == null && category === "beer";
  if (category !== "beer" || !isComparablePintServing({ cheapestPint: label })) return false;
  if (typeof label === "string" && !beerLabel(label)) return false;
  if (serving == null) return true;
  if (typeof serving !== "string") return false;
  const value = serving.trim();
  return value === "" || value.toLowerCase() === "unknown" || abbreviatedPint(value) || isPintServingField(value);
}

export function effectiveBeerServing(category: unknown, serving: string | null, label: unknown): string | null {
  const unlabelled = serving === null || serving.trim() === "" || serving.trim().toLowerCase() === "unknown" || abbreviatedPint(serving);
  return unlabelled && beerPintServing(category, serving, label) ? "pint" : serving;
}

/** A published beer row that counts as a pint. A cider counts only with a recorded pint serving. */
export function listedBeerPintRow(row: { category: string; servingSize?: string | null; drinkLabel?: string | null }): boolean {
  return (drinkSubtypeFromText(row.drinkLabel, "beer")?.id !== "beer-cider" || isPintServingField(row.servingSize))
    && beerPintServing(row.category, row.servingSize, row.drinkLabel);
}

/**
 * A recorded price for a pint of beer. Wine, other drinks, a bottle or an estimate leave a pub on its area estimate.
 * An old beer row with no label and no serving is a pint, as `runtimePintBundleRows` reads it.
 */
export function isRecordedPintPrice(row: { category: string; servingSize?: string | null; drinkLabel?: string | null; standing?: string }): boolean {
  if (row.standing === "estimate" || row.category !== "beer") return false;
  return (!row.drinkLabel?.trim() && row.servingSize == null) || listedBeerPintRow(row);
}
