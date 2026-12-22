import "server-only";

import { drinkBrandCandidateForVenue, findDrinkBrandLandingBrand } from "@/lib/drinkBrandLanding";
import { loadPintPriceLandingVenuesOrThrow } from "@/lib/pintPriceLandingDataset.server";

export type ListedBeerPrice = readonly [venueId: string, priceGbp: number];

/** Every London pub's price for one beer, by the selector /drink/<beer> prints. Null for a beer we do not know. */
export async function listedBeerPrices(beerId: string): Promise<ListedBeerPrice[] | null> {
  const brand = findDrinkBrandLandingBrand(beerId);
  if (!brand) return null;
  return (await loadPintPriceLandingVenuesOrThrow()).flatMap((venue) => {
    const row = drinkBrandCandidateForVenue(venue, brand);
    return row ? [[row.venueId, row.priceGbp] as const] : [];
  });
}
