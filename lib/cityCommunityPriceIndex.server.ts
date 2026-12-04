import "server-only";

import type { CityId } from "@/lib/cities";
import { isNationalBaseVenueId, venueIdMatchesCity } from "@/lib/cityVenueIds";
import {
  readCommunityPriceCategoryIndex,
  type CommunityPriceCategoryIndexResult,
} from "@/lib/communityPriceStore";
import type { DrinkCategory } from "@/lib/drinks";

/** The category index for one city's curated venues. A national base pub belongs to no city. NEVER throws. */
export async function readCityCommunityPriceCategoryIndex(
  categories: readonly DrinkCategory[],
  cityId: CityId,
  now: number = Date.now(),
): Promise<CommunityPriceCategoryIndexResult> {
  const result = await readCommunityPriceCategoryIndex(categories, now);
  return {
    ...result,
    prices: result.prices.filter(
      (row) => !isNationalBaseVenueId(row.venueId) && venueIdMatchesCity(row.venueId, cityId),
    ),
  };
}
