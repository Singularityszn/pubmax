import type { Drink } from "@/lib/drinks";

// These categories keep the rating IDs that predate measured menu entries.
export function sharesRatingAcrossServings(category: Drink["category"]): boolean {
  return category === "coffee" || category === "alcohol-free";
}

/** A guest can select each measure independently without moving any ratings. */
export function drinkMenuKey(drink: Drink): string {
  const serving = drink.servingSize?.trim();
  return serving && drink.provenance.lane === "drink-price-update" && sharesRatingAcrossServings(drink.category)
    ? JSON.stringify([drink.id, serving])
    : drink.id;
}
