import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { measureIsPint, type DrinkMeasure } from "@/lib/drinkMeasure";
import { drinkCategoriesInText, drinkCategoryFromText } from "@/lib/drinkCategoryFromText";
import { namesZeroBeer } from "@/lib/nonAlcoholicDrinks";

/** Typed drinks that no shared drink word names. "Milk stout" is still a beer. */
const TYPED_OTHER_DRINK =
  /^(?:(?:a\s+)?(?:cup|glass|mug|jug|pint)\s+of\s+)?(?:(?:tap\s+)?water|milk|tea|pimm['’]?s)$|\bbaby\s+guinness\b/i;

/** A menu label may call a beer "red", so a typed "House red" also has to name no other drink. */
function isPintOfBeer(drink: string): boolean {
  if (namesZeroBeer(drink) || TYPED_OTHER_DRINK.test(drink.trim())) return false;
  const named = drinkCategoryFromText(drink);
  return isRecordedPintPrice({ category: "beer", servingSize: "pint", drinkLabel: drink })
    && (named === null || named === "beer" || drinkCategoriesInText(drink.toLowerCase()).has("beer"));
}

type DropPrice = {
  priceGbp?: number | null;
  measure?: DrinkMeasure | null;
  drink?: string | null;
  provenance?: string | null;
  optimistic?: unknown;
};

/** The drop list keeps every serving. Only a priced beer pint can set a pint price. */
export function isPintPricedDrop(drop: DropPrice): drop is DropPrice & { priceGbp: number } {
  return !drop.optimistic && drop.provenance !== "demo"
    && typeof drop.priceGbp === "number" && Number.isFinite(drop.priceGbp) && drop.priceGbp > 0
    && measureIsPint(drop.measure) && isPintOfBeer(drop.drink ?? "");
}

export function isDatedPriceLog(drop: { era?: string | null; provenance: string }): boolean {
  const era = drop.era?.trim().toLowerCase();
  return (!era || era === "tonight") && drop.provenance === "contributor";
}
