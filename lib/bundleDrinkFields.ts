import { UK_PRICE_BUNDLE_DRINK_LABEL_MAX } from "@/lib/restaurantMenuPrice.mjs";

// Drink label + subtype fields on UK price bundle rows. Computed at bundle-build
// time from a lane's printed drink name; never guessed without label text.

import type { DrinkCategory } from "@/lib/drinks";
import { drinkSubtypeFromText, findSubtype } from "@/lib/drinkSubtypes";
import { LOW_NO_MAX_ABV } from "@/lib/nonAlcoholicDrinks";

// Reviewed PubWatch menu servings are not shorthand for a standard glass.
const MENU_WINE_SERVINGS = new Set([
  "50ml", "70ml", "100ml", "187ml",
  "bottle", "glass", "small", "medium", "large", "unlabelled smallest", "regular", "M", "S", "Sml", "sml",
]);

export function isMenuOnlyWineServing(value: unknown): boolean {
  return value === undefined || (typeof value === "string" && MENU_WINE_SERVINGS.has(value));
}

export { UK_PRICE_BUNDLE_DRINK_LABEL_MAX };

export function normalizeUkPriceBundleDrinkLabel(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") return null;
  // A "Guinness - £5.50" line leaves its separator on the printed name.
  // The dash in a Scottish beer's shilling mark belongs to the name.
  const name = value.trim();
  const trimmed = /\d+\/-$/u.test(name) ? name : name.replace(/\s*[-\u2013\u2014]+$/u, "");
  if (!trimmed) return null;
  if (trimmed.length <= UK_PRICE_BUNDLE_DRINK_LABEL_MAX) return trimmed;
  return trimmed.slice(0, UK_PRICE_BUNDLE_DRINK_LABEL_MAX);
}

/** Classify a printed name into at most one closed subtype, or null. */
function ukPriceBundleDrinkSubtype(
  drinkLabel: string,
  category: string,
): string | null {
  const hit = drinkSubtypeFromText(drinkLabel, category as DrinkCategory);
  return hit?.id ?? null;
}

export function bundleDrinkFieldsFromPrintedName(
  printedName: string | null | undefined,
  category: string,
  subtypeCache?: Map<string, string | null>,
): { drinkLabel?: string; drinkSubtype?: string } {
  const drinkLabel = normalizeUkPriceBundleDrinkLabel(printedName);
  if (!drinkLabel) return {};
  // Only the printed label and category determine the inferred subtype.
  // The listing's stated subtype is applied separately to each row below.
  const key = `${category}\0${drinkLabel}`;
  let drinkSubtype = subtypeCache?.get(key);
  if (drinkSubtype === undefined) {
    drinkSubtype = ukPriceBundleDrinkSubtype(drinkLabel, category);
    subtypeCache?.set(key, drinkSubtype);
  }
  return drinkSubtype ? { drinkLabel, drinkSubtype } : { drinkLabel };
}

const printedStyles = new Map([
  ["WHITE", "wine-white"], ["RED", "wine-red"], ["ROSÉ", "wine-rose"], ["SPARKLING", "wine-sparkling"],
  // “Hazy” alone suggests IPA. The full descriptor names a pale ale.
  ["Hazy pale", "beer-pale-ale"], ["Lager", "beer-lager"],
  ["Spritzes", "cocktail-spritz"],
  ["Single Pot Still", "whisky-irish"], ["Single Malt", "whisky-single-malt"],
]);

/** A menu section can distinguish a rosé Pinot Grigio from a white one.
 * Keep that choice and the printed strength local to this particular row. */
export function operatorBundleDrinkFields(
  row: { drinkLabel?: string; drinkName?: string; printedStyle?: string; printedAbv?: number },
  category: string,
  subtypeCache?: Map<string, string | null>,
): { drinkLabel?: string; drinkSubtype?: string; printedStyle?: string; abv?: number } {
  const fields = bundleDrinkFieldsFromPrintedName(row.drinkLabel ?? row.drinkName, category, subtypeCache);
  const style = row.printedStyle && printedStyles.get(row.printedStyle);
  const classified = style && fields.drinkLabel && isValidBundleDrinkSubtypeForRow(category, style)
    ? { ...fields, drinkSubtype: style, printedStyle: row.printedStyle }
    : fields;
  return row.printedAbv === undefined ? classified : { ...classified, abv: row.printedAbv };
}

function validGuestAle(row: Record<string, unknown>) {
  const { abv, drinkLabel, servingSize } = row;
  return row.guestAleVenueId === row.venueId && row.publisher === "Pintchecker" && row.lane === "listing-site" &&
    row.menuOnly === true && row.category === "beer" && typeof drinkLabel === "string" && drinkLabel.includes(" - ") &&
    (servingSize === "Third pint" || servingSize === "Half pint" || servingSize === "Pint") &&
    row.assumedPint === undefined && row.printedStyle === undefined && typeof abv === "number" && abv > LOW_NO_MAX_ABV && abv <= 100;
}

export function hasValidOperatorDetails(row: Record<string, unknown>, source?: { publisher: string }): boolean {
  const { abv, category, drinkLabel, printedStyle } = row;
  if (row.guestAleVenueId !== undefined) return validGuestAle(row);
  if (abv === undefined && printedStyle === undefined) return true;
  if (row.lane !== "site-harvest" || row.standing !== "listed" || !source?.publisher || row.publisher !== source.publisher ||
      typeof drinkLabel !== "string" || !drinkLabel.trim()) return false;
  if (printedStyle !== undefined && (typeof printedStyle !== "string" || !printedStyles.has(printedStyle) ||
      printedStyles.get(printedStyle) !== row.drinkSubtype)) return false;
  if (abv === undefined) return true;
  if (typeof abv !== "number" || !Number.isFinite(abv) || abv < 0 || abv > 100) return false;
  if (category === "beer") return abv > LOW_NO_MAX_ABV;
  if (category === "alcohol-free") return abv <= LOW_NO_MAX_ABV;
  return true;
}

export function bundleRowDedupeDrinkKey(row: {
  drinkLabel?: string | null;
  servingSize?: string | null;
}): string {
  const label = typeof row.drinkLabel === "string" ? row.drinkLabel.trim().toLowerCase() : "";
  const serving = typeof row.servingSize === "string" ? row.servingSize.trim().toLowerCase() : "";
  return `${label}\0${serving}`;
}

export function isValidBundleDrinkSubtypeForRow(
  category: string,
  drinkSubtype: unknown,
): boolean {
  if (drinkSubtype === undefined || drinkSubtype === null) return true;
  if (typeof drinkSubtype !== "string" || !drinkSubtype.trim()) return false;
  const hit = findSubtype(drinkSubtype);
  return hit !== null && hit.category === category;
}

// An assumed pint needs its label and cannot qualify for the sub-£2 exception.
export function listingServingFields(row: { servingSize?: unknown; assumedPint?: unknown }, category: string) {
  if (typeof row.servingSize !== "string") return {};
  // Directory cider uses "other". The source flag is required for both categories.
  const assumed = row.assumedPint === true && (category === "beer" || category === "other") &&
    row.servingSize.toLowerCase() === "pint";
  return assumed ? { servingSize: row.servingSize, assumedPint: true as const } : { servingSize: row.servingSize };
}

/** Keep specific styles such as rosé, but trust the wine column over a colour guessed from a name. */
export function listingBundleDrinkFields(
  row: { drinkLabel?: string | null; drinkSubtype?: unknown },
  category: string,
  subtypeCache?: Map<string, string | null>,
): { drinkLabel?: string; drinkSubtype?: string } {
  const fields = bundleDrinkFieldsFromPrintedName(row.drinkLabel ?? null, category, subtypeCache);
  const stated = row.drinkSubtype;
  if (!fields.drinkLabel || typeof stated !== "string" || !isValidBundleDrinkSubtypeForRow(category, stated)) return fields;
  const wineColour = (stated === "wine-red" || stated === "wine-white") &&
    (fields.drinkSubtype === "wine-red" || fields.drinkSubtype === "wine-white");
  return !fields.drinkSubtype || wineColour ? { ...fields, drinkSubtype: stated } : fields;
}
