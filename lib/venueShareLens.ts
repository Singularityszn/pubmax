// A venue share keeps the drink the sheet is showing.
//
// With a drink or experience lens on, the sheet's price is that lens's figure
// (a £2.20 Flat White), not the pint. The share text names that figure, and
// the link carries the query keys that make the recipient's sheet show it.
// `drinkMax` and `sub` stay with `drink` because they decide which listed
// serving is the figure. Nothing else from the sender's address travels.

import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import type { DrinkCategory } from "@/lib/drinks";
import type { MapExperienceLens, MapLensPrice } from "@/lib/mapExperienceLens";

const DRINK_FIGURE_KEYS = ["sub", "drinkMax"] as const;

/** The words under a lens figure: the listed drink and serving, else the category. */
export function lensPriceLabel(price: Pick<MapLensPrice, "drinkLabel" | "servingSize" | "categoryLabel">): string {
  return price.drinkLabel
    ? listedPourDrinkLabel({ drink: price.drinkLabel, servingSize: price.servingSize ?? null })
    : price.categoryLabel;
}

export type VenueShareLensInput = {
  experienceLens: MapExperienceLens;
  drinkLensCategory: DrinkCategory | null;
  /** The lens figure the sheet shows for this venue, or null. */
  lensPrice: MapLensPrice | null;
};

export type VenueShareLens = {
  query: string;
  /** Null when the lens has no figure here: the share then names no price. */
  price: { label: string; priceGbp: number } | null;
};

/** The lens part of a venue share, or null when the sheet shows the pint. */
export function venueShareLens(input: VenueShareLensInput, liveSearch: string): VenueShareLens | null {
  const params = new URLSearchParams();
  if (input.experienceLens !== "all") {
    params.set("experience", input.experienceLens);
  } else if (input.drinkLensCategory) {
    params.set("drink", input.drinkLensCategory);
    const live = new URLSearchParams(liveSearch);
    if (live.get("drink") === input.drinkLensCategory) {
      for (const key of DRINK_FIGURE_KEYS) {
        const value = live.get(key);
        if (value) params.set(key, value);
      }
    }
  } else {
    return null;
  }
  const price = input.lensPrice;
  return {
    query: params.toString(),
    price: price ? { label: lensPriceLabel(price), priceGbp: price.priceGbp } : null,
  };
}
