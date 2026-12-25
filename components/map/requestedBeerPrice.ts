import { favoritePintPriceEvidence, type Beer } from "@/lib/beers";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { Venue } from "@/lib/venues";

/** The requested beer's comparable pint, or null. A half, bottle, estimate or other beer never answers. */
export function requestedBeerLensPrice(venue: Venue, beer: Beer): MapLensPrice | null {
  const evidence = favoritePintPriceEvidence(venue, beer.id);
  if (!evidence) return null;
  return {
    venueId: venue.id,
    priceGbp: evidence.priceGbp,
    category: "beer",
    categoryLabel: beer.label,
    drinkLabel: beer.label,
    servingSize: "pint",
    source: "listed-menu",
  };
}
