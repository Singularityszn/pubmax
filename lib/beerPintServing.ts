import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { headlineDrink } from "@/lib/headlineDrink";
import { drinkCategoriesInText } from "@/lib/drinkCategoryFromText";

// Beer names that the drink keywords also read as a cocktail, a whisky or a wine.
const BEER_STYLE_WORDS = /\b(?:sour|rye|white|red)\b/gi;

function abbreviatedPint(value: string): boolean {
  return /^(?:1\s*)?pt$/i.test(value.trim());
}

/** Resolve a recorded beer serving without changing other drinks or named measures. */
export function beerPintServing(category: unknown, serving: unknown, label: unknown, allowLegacyUnlabelled = false): boolean {
  const unnamed = label == null || (typeof label === "string" && !label.trim());
  const unrecorded = serving == null || (typeof serving === "string" && (!serving.trim() || serving.trim().toLowerCase() === "unknown"));
  if (unnamed && unrecorded) return allowLegacyUnlabelled && serving == null && category === "beer";
  if (category !== "beer" || !isComparablePintServing({ cheapestPint: label })
    || (typeof label === "string" && isNonAlcoholicDrink(label))) return false;
  if (typeof label === "string" && label.trim() && !headlineDrink(label)
    && !isPintServingField(label)) return false;
  const namedCategories = typeof label === "string" ? drinkCategoriesInText(label.replace(BEER_STYLE_WORDS, " ")) : new Set<string>();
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
