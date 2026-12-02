import { isPintServingField } from "@/lib/comparablePint.mjs";
import { stableVenueIdFromKey, venueCoordsGroupingKey } from "@/lib/venues";
import { BUNDLE_DEFAULT_CATEGORY, bundlePricesForCategory, strongestBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

export function ukBaseReviewedPriceKey(name: string, address: string, lat: number, lng: number): string | null {
  return name && address ? stableVenueIdFromKey(venueCoordsGroupingKey(name, address, lat, lng)) : null;
}

export function currentBaseListedPint(rows: readonly UkPriceBundleRow[], now = Date.now()) {
  const currentPints = rows.filter((row) => row.category === BUNDLE_DEFAULT_CATEGORY &&
    isPintServingField(row.servingSize) && strongestBundleRow([row], now).standing === "listed");
  return bundlePricesForCategory(currentPints, BUNDLE_DEFAULT_CATEGORY).listed;
}
