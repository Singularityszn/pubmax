import { drinkCategoryFromText } from "@/lib/drinkCategoryFromText";
import type { DrinkCategory } from "@/lib/drinks";
import type { VenueKind } from "@/lib/venueKinds";

const drinks: Record<DrinkCategory, string> = {
  beer: "🍺", wine: "🍷", coffee: "☕", cocktail: "🍸",
  whisky: "🥃", gin: "🥃", rum: "🥃", vodka: "🥃", shot: "🥃",
  "alcohol-free": "🥤", "soft-drink": "🥤", other: "🍹",
};

export function venueListPicture(kind: VenueKind = "pub", category?: DrinkCategory | null, anchor?: string) {
  if (category === null) return "📍";
  if (category) return drinks[category];
  if (kind === "cafe") return drinks.coffee;
  if (kind === "food" || kind === "restaurant") return "🍽️";
  if (kind === "pub") return drinks.beer;
  const drink = anchor && drinkCategoryFromText(anchor);
  return drink ? drinks[drink] : "📍";
}
