import type { ListedPourObservation } from "@/lib/landingNonBeerEligibility";
import { cheapestDrinkOfNewestReading } from "@/lib/priceObservationDate";
import { isAuthoritativeBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

export type NamedDrink = {
  /** The bundle category the drink is sold under, so a mocktail never counts as the cocktail. */
  category: "cocktail" | "coffee";
  /** Every menu name that is this drink made plainly, in lower case. */
  names: readonly string[];
};

/** Servings that are one drink. A pitcher, a sharer or a mocktail is another purchase. */
const ONE_DRINK = new Set(["not stated", "cocktail", "single drink", "each", "glass", "cup"]);

const plainName = (label: string) =>
  label.replace(/\u2019/g, "'").replace(/\s*\((?:v|vg|ve)\)\s*$/i, "").replace(/\s+/g, " ").trim();

/**
 * One pub's price for a drink that is the same drink everywhere, or null. The
 * menu name must be the plain drink exactly: a flavoured, alcohol-free or
 * shared version costs a different amount for a different thing.
 */
export function namedDrinkOffer(drink: NamedDrink, rows: readonly UkPriceBundleRow[], now: number): ListedPourObservation | null {
  const row = cheapestDrinkOfNewestReading(
    rows.filter((each) =>
      each.category === drink.category && each.standing === "listed" && each.sourceUrl && isAuthoritativeBundleRow(each) &&
      ONE_DRINK.has((each.servingSize ?? "not stated").toLowerCase()) &&
      drink.names.includes(plainName(each.drinkLabel ?? "").toLowerCase())),
    (each) => `${plainName(each.drinkLabel!).toLowerCase()}\0${each.servingSize ?? ""}\0${each.priceColumn ?? ""}`,
    (each) => each,
    now,
  );
  if (!row?.sourceUrl) return null;
  const label = plainName(row.drinkLabel!);
  return {
    pricePence: Math.round(row.priceGbp * 100),
    drink: label === label.toUpperCase() ? label.charAt(0) + label.slice(1).toLowerCase() : label,
    servingSize: null,
    sourceUrl: row.sourceUrl,
    observedAt: row.observedAt,
  };
}
