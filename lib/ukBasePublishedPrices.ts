import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { listedBeerPintRow } from "@/lib/beerPintServing";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { stableVenueIdFromKey, venueCoordsGroupingKey } from "@/lib/venues";
import { BUNDLE_DEFAULT_CATEGORY, strongestBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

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
  if (reviewedBaseClub(pub.id)) return rowsFor(pub.id).filter((row) => row.venueId === pub.id && row.menuOnly);
  const reviewedId = ukBaseReviewedPriceKey(pub.sourceName, pub.address, pub.lat, pub.lng);
  return [
    ...rowsFor(pub.id),
    ...(pub.curatedVenueId ? rowsFor(pub.curatedVenueId) : []),
    ...(reviewedId ? rowsFor(reviewedId).filter((row) => row.lane === "drink-price-update") : []),
  ];
}

export function curatedReviewedPriceKeys(pubs: readonly UkBasePriceIdentity[], rowsFor: (id: string) => readonly UkPriceBundleRow[]): Record<string, string[]> {
  const owners = new Map<string, UkBasePriceIdentity[]>();
  for (const pub of pubs) {
    if (pub.curatedVenueId) owners.set(pub.curatedVenueId, [...(owners.get(pub.curatedVenueId) ?? []), pub]);
  }
  return Object.fromEntries([...owners].flatMap(([id, matches]) => {
    if (matches.length !== 1) return [];
    const keys = [...new Set(ukBasePriceRows(matches[0]!, rowsFor)
      .filter((row) => row.lane === "drink-price-update").map((row) => row.venueId))];
    return keys.length ? [[id, keys]] : [];
  }));
}

export function currentBaseListedPint(rows: readonly UkPriceBundleRow[]) {
  const currentPints = rows.filter((row) => row.category === BUNDLE_DEFAULT_CATEGORY &&
    strongestBundleRow([row]).standing === "listed" &&
    listedBeerPintRow(row));
  return runtimeBundlePricesForCategory(currentPints, BUNDLE_DEFAULT_CATEGORY).listed;
}
