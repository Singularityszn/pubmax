import { listedBeerPintRow } from "@/lib/beerPintServing";
import { isPintServingField } from "@/lib/comparablePint.mjs";
import { headlineDrink } from "@/lib/headlineDrink";
import type { ListedPriceInput } from "@/lib/priceTier";

/** The named pint the drinks tab prints when a pub has a listed price but no menu. */
export function listedMenuPint(listed: ListedPriceInput | null | undefined): { drinkLabel: string; priceGbp: number } | null {
  const drinkLabel = headlineDrink(listed?.drinkLabel);
  if (!listed || !drinkLabel || !isPintServingField(listed.servingSize)
    || !listedBeerPintRow({ category: "beer", drinkLabel, servingSize: listed.servingSize })) return null;
  return { drinkLabel, priceGbp: listed.priceGbp };
}
