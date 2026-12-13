import { comparablePint } from "@/lib/comparablePint.mjs";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { SlimVenue } from "@/lib/venuesSlim";

export const LONDON_NEARBY_PRICES_FILE = "nearby_london_prices.json";

export function londonNearbyPriceRows(
  rows: readonly SlimVenue[],
  pintNames?: ReadonlyMap<string, string>,
): SlimVenue[] {
  return rows.flatMap((row) => {
    if (row.retired || !isPubVenueKind(row.kind) || comparablePint(row) === null) return [];
    const cheapestPint = pintNames?.get(row.id);
    return [cheapestPint && !row.cheapestPint ? { ...row, cheapestPint } : row];
  });
}
