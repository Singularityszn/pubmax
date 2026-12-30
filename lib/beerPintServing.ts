import { newestPintRowPrices } from "@/lib/newestBeerPrice";
import type { VenueKind, VenuePrice } from "@/lib/venues";
import { isComparablePintServing, isPintServingField } from "@/lib/comparablePint.mjs";
import { isBoardBeerPint } from "@/lib/boardBeerPint.mjs";
import { hasIrishPintSize, isKnightsDraughtPint, isLivePintBundleRow, isLivePintPriceRow, meetsPublishedPintBand } from "@/lib/priceRowEligibility.mjs";
import { isNonAlcoholicDrink } from "@/lib/nonAlcoholicDrinks";
import { headlineDrink } from "@/lib/headlineDrink";
import { drinkCategoriesInText } from "@/lib/drinkCategoryFromText";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";

// Beer names that the drink keywords also read as a cocktail, a whisky or a wine.
const BEER_STYLE_WORDS = /\b(?:sour|rye|white rose(?= best bitter\b)|white|red)\b/gi;

function abbreviatedPint(value: string): boolean {
  return /^(?:1\s*)?pt$/i.test(value.trim());
}

// Builds and venue reads classify the same few thousand labels for every pub.
const LABEL_CACHE_LIMIT = 10_000;

function cachedLabelRead(read: (label: string) => boolean): (label: string) => boolean {
  const cache = new Map<string, boolean>();
  return (label) => {
    const cached = cache.get(label);
    if (cached !== undefined) return cached;
    if (cache.size >= LABEL_CACHE_LIMIT) cache.clear();
    const result = read(label);
    cache.set(label, result);
    return result;
  };
}

const CIDER_LABELS = new Set([
  "aspall cyder", "aspall suffolk cyder", "blush cider", "draught cyder",
  "inch’s cider", "inch's cider", "inches", "lilley’s pina colada cider",
  "lilley’s rhubarb cider", "saxby cider", "saxby flavoured cider",
  "strongbow", "old mout", "old mount berries & cherries",
  "somersby apple", "somersby black",
  "old mout berries & cherries", "old mout strawberry apple",
  "old mout kiwi & lime", "old mout mango & passion fruit",
  "bulmers", "bulmers original", "magners 568ml", "stowford press",
  "inches apple", "orchard thieves", "cornish orchard blush", "cornish orchard golden",
  "guest scrumpy (varies)", "iford (various) 4.0%", "iford wild juice 4.7%",
  "weston’s vintage 8.2%", "weston’s old rosie", "thatcher’s gold england 5.5%",
  "gwynt y ddraig black dragon", "gwynt y ddraig black dragon 6.5% abv",
  "gwynt y ddraig orchard gold", "gwynt y draig orchard gold",
  "broome farm blossom (medium dry)", "ross-on-wye headless man (medium dry)",
  "ross-on-wye suzie's catch (medium sweet)", "the newt winston 2018 (568ml bottle)",
  "biddenden vineyard biddies 5", "biddenden vineyard biddies berries",
  "biddenden vineyard elderpear", "biddenden vineyard kentish kiss", "biddenden vineyard strawberry mint",
]);

// Cider makers whose menus print the maker or the drink, not the word cider.
const CIDER_MAKER = /\b(?:kopp?aberg|rattler|lilley['’]s|pulpt|sandford orchards|devon mist)\b/i;

// A "Draught Beer and Cider" heading names the menu section, not the drink.
const BEER_AND_CIDER_HEADING = /^.*?\b(?:beer\s*(?:and|&)\s*cider|cider\s*(?:and|&)\s*beer)\b\s*/i;

const ciderLabel = cachedLabelRead((label) => {
  const drink = label.replace(BEER_AND_CIDER_HEADING, "").trim();
  return CIDER_LABELS.has(drink.toLowerCase()) || CIDER_MAKER.test(drink) ||
    (!/\b(?:cocktail|shandy)\b/i.test(drink) && drinkSubtypeFromText(drink, "beer")?.id === "beer-cider");
});

/** Cider is listed as cider. It is never a pub's pint, its cheapest beer or a city's cheapest pint. */
export function isCiderLabel(label: unknown): boolean {
  return typeof label === "string" && ciderLabel(label);
}

// Cider and alcohol-free options keep their menu entries without setting the pub's beer price.
function eligiblePintLabel(label: unknown): boolean {
  return !isCiderLabel(label) && !(typeof label === "string" && isNonAlcoholicDrink(label));
}

export function isBeerPintPriceRow(row: Parameters<typeof isLivePintPriceRow>[0]): boolean {
  return isLivePintPriceRow(row) && eligiblePintLabel(row.pint_name);
}

export function isBeerPintBundleRow(row: Parameters<typeof isLivePintBundleRow>[0]): boolean {
  return isLivePintBundleRow(row) && eligiblePintLabel(row?.drinkLabel);
}

const beerLabel = cachedLabelRead((label) => {
  if (isNonAlcoholicDrink(label)) return false;
  if (label.trim() && !headlineDrink(label) && !isPintServingField(label)) return false;
  // Cherry Reds lists this 4% pale ale by name. The general taxonomy treats juice as a soft drink.
  if (label.trim().toLowerCase() === "twisted barrel pixel juice pale") return true;
  const namedCategories = drinkCategoriesInText(label.replace(BEER_STYLE_WORDS, " "));
  return namedCategories.size === 0 || (namedCategories.has("beer")
    && [...namedCategories].every((named) => named === "beer" || named === "coffee"));
});

/** Resolve a recorded beer serving without changing other drinks or named measures. */
export function beerPintServing(category: unknown, serving: unknown, label: unknown, allowLegacyUnlabelled = false): boolean {
  const unnamed = label == null || (typeof label === "string" && !label.trim());
  const unrecorded = serving == null || (typeof serving === "string" && (!serving.trim() || serving.trim().toLowerCase() === "unknown"));
  if (unnamed && unrecorded) return allowLegacyUnlabelled && serving == null && category === "beer";
  if (category !== "beer") return false;
  if (isBoardBeerPint(label, serving)) return true;
  if (!isComparablePintServing({ cheapestPint: label })) return false;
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

/** A published beer row that counts as a pint. A cider never does. */
export function listedBeerPintRow(row: {
  category: string; servingSize?: string | null; drinkLabel?: string | null; priceColumn?: number; menuOnly?: boolean;
  venueId?: string;
}): boolean {
  if (row.menuOnly || row.priceColumn !== undefined || isCiderLabel(row.drinkLabel)) return false;
  return isKnightsDraughtPint(row) || beerPintServing(row.category, hasIrishPintSize(row) ? "pint" : row.servingSize, row.drinkLabel);
}

/**
 * A recorded price for a pint of beer. Wine, other drinks, a bottle or an estimate leave a pub on its area estimate.
 * A published full pint can be below £2. An ambiguous price leaves the estimate available.
 * An old beer row with no label and no serving is a pint, as `runtimePintBundleRows` reads it.
 */
export function isRecordedPintPrice(row: {
  category: string;
  servingSize?: string | null;
  drinkLabel?: string | null;
  priceColumn?: number;
  menuOnly?: boolean;
  standing?: string;
  lane?: string;
  priceGbp?: number;
  sourceUrl?: string | null;
  publisher?: string | null;
  source?: { label: string; url: string };
}): boolean {
  if (row.menuOnly || row.standing === "estimate" || row.category !== "beer") return false;
  if ((row.standing === "listed" || row.lane === "publisher") && !meetsPublishedPintBand(row)) return false;
  return (!row.drinkLabel?.trim() && row.servingSize == null) || listedBeerPintRow(row);
}

/** Restaurant drink rows stay on the menu. Only a food anchor can price the restaurant. */
export function newestVenuePints(rows: readonly VenuePrice[], kind: VenueKind | undefined, now: number): VenuePrice[] {
  return kind === "restaurant" ? [] : newestPintRowPrices(rows.filter(isBeerPintPriceRow), now);
}
