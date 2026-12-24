// A venue share keeps the drink the sheet is showing.
//
// With a drink or experience lens on, the sheet's price is that lens's figure
// (a £2.20 Flat White), not the pint. The share text names that figure, and
// the link carries the lens keys that make the recipient's sheet show it. The
// keys come from the map's typed state through the map link encoder, never
// from the address bar, which can lag the state and can hold keys of the
// sender's own that the encoder would never write.

import { listedPourDrinkLabel } from "@/lib/landingNonBeerEligibility";
import type { DrinkCategory } from "@/lib/drinks";
import { MAP_EXPERIENCE_LENS_URL_PARAM, type MapExperienceLens, type MapLensPrice } from "@/lib/mapExperienceLens";

/** The words under a lens figure: the listed drink and serving, else the category. */
export function lensPriceLabel(price: Pick<MapLensPrice, "drinkLabel" | "servingSize" | "categoryLabel">): string {
  return price.drinkLabel
    ? listedPourDrinkLabel({ drink: price.drinkLabel, servingSize: price.servingSize ?? null })
    : price.categoryLabel;
}

export type VenueShareLensInput = {
  experienceLens: MapExperienceLens;
  drinkLensCategory: DrinkCategory | null;
  /** True when one named beer's own prices own the map, so the pint is not the figure shown. */
  namedBeer?: boolean;
  /** `encodeDrinkLensSearch` of the map's current filters and drink budget. */
  drinkLensSearch: string;
  /** The lens figure the sheet shows for this venue, or null. */
  lensPrice: MapLensPrice | null;
};

export type VenueShareLens = {
  query: string;
  /** Null when the lens has no figure here: the share then names no price. */
  price: { label: string; priceGbp: number } | null;
};

/** The lens part of a venue share, or null when the sheet shows the pint. */
export function venueShareLens(input: VenueShareLensInput): VenueShareLens | null {
  const { drinkLensCategory, drinkLensSearch } = input;
  let query: string;
  if (input.experienceLens !== "all") {
    query = new URLSearchParams({ [MAP_EXPERIENCE_LENS_URL_PARAM]: input.experienceLens }).toString();
  } else if (drinkLensCategory) {
    query = new URLSearchParams(drinkLensSearch).get("drink") === drinkLensCategory
      ? drinkLensSearch
      : new URLSearchParams({ drink: drinkLensCategory }).toString();
  } else if (input.namedBeer) {
    query = drinkLensSearch;
  } else {
    return null;
  }
  const price = input.lensPrice;
  return { query, price: price ? { label: lensPriceLabel(price), priceGbp: price.priceGbp } : null };
}
