import { comparablePint } from "@/lib/comparablePint.mjs";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { SlimVenue } from "@/lib/venuesSlim";

export const LONDON_NEARBY_PRICES_FILE = "nearby_london_prices.json";

export function londonNearbyPriceRows(rows: readonly SlimVenue[], now: number): SlimVenue[] {
  return rows.filter((row) => !row.retired && isPubVenueKind(row.kind)
    && comparablePint(row, now) !== null);
}
