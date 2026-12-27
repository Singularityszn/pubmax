import type { DrinkCategory } from "@/lib/drinks";
import type { CategoryPriceIndexStatus, MapLensPrice } from "@/lib/mapExperienceLens";
import { isPubVenue } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";

export type DrinkCoverageCount = { count: number; total: number; status: CategoryPriceIndexStatus };

/**
 * The spatial loader owns the scope, so these are loaded pubs, never London totals.
 * `greyPubIds` are the loaded pubs whose pin has no figure under this drink.
 */
export function mapDrinkCoverage(
  venues: readonly Venue[],
  category: DrinkCategory,
  prices: ReadonlyMap<string, MapLensPrice> | null,
  status: CategoryPriceIndexStatus,
): DrinkCoverageCount & { greyPubIds: string[] } {
  const pubs = new Map(venues.filter(isPubVenue).map((venue) => [venue.id, venue]));
  const greyPubIds: string[] = [];
  for (const venue of pubs.values()) {
    const coloured = category === "beer" && !prices
      ? typeof venue.cheapestPrice === "number" && Number.isFinite(venue.cheapestPrice)
      : prices?.has(venue.id);
    if (!coloured) greyPubIds.push(venue.id);
  }
  return { count: pubs.size - greyPubIds.length, total: pubs.size, status, greyPubIds };
}
