import "server-only";

import { drinkBrandCandidateForVenue, findDrinkBrandLandingBrand } from "@/lib/drinkBrandLanding";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";

export type ListedBeerPrice = readonly [venueId: string, priceGbp: number];

/** Every London pub's price for one beer, by the selector /drink/<beer> prints. */
export async function listedBeerPrices(beerId: string): Promise<ListedBeerPrice[]> {
  const brand = findDrinkBrandLandingBrand(beerId);
  if (!brand) return [];
  return (await loadPintPriceLandingVenues()).flatMap((venue) => {
    const row = drinkBrandCandidateForVenue(venue, brand);
    return row ? [[row.venueId, row.priceGbp] as const] : [];
  });
}
