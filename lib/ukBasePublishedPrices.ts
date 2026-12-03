import { isPintServingField } from "@/lib/comparablePint.mjs";
import { stableVenueIdFromKey, venueCoordsGroupingKey } from "@/lib/venues";
import { BUNDLE_DEFAULT_CATEGORY, bundlePricesForCategory, strongestBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

function ukBaseReviewedPriceKey(name: string, address: string, lat: number, lng: number): string | null {
  return name && address ? stableVenueIdFromKey(venueCoordsGroupingKey(name, address, lat, lng)) : null;
}

export type UkBasePriceIdentity = {
  id: string;
  sourceName: string;
  address: string;
  lat: number;
  lng: number;
  curatedVenueId: string;
};

export function ukBasePriceRows(
  pub: UkBasePriceIdentity,
  rowsFor: (venueId: string) => readonly UkPriceBundleRow[],
): UkPriceBundleRow[] {
  const reviewedId = ukBaseReviewedPriceKey(pub.sourceName, pub.address, pub.lat, pub.lng);
  return [
    ...rowsFor(pub.id),
    ...(pub.curatedVenueId ? rowsFor(pub.curatedVenueId) : []),
    ...(reviewedId ? rowsFor(reviewedId).filter((row) => row.lane === "drink-price-update") : []),
  ];
}

export function currentBaseListedPint(rows: readonly UkPriceBundleRow[], now = Date.now()) {
  const currentPints = rows.filter((row) => row.category === BUNDLE_DEFAULT_CATEGORY &&
    isPintServingField(row.servingSize) && strongestBundleRow([row], now).standing === "listed");
  return bundlePricesForCategory(currentPints, BUNDLE_DEFAULT_CATEGORY).listed;
}
