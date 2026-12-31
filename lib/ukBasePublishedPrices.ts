import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { GUINNDEX_PUBLISHER } from "@/lib/harvest/guinndex";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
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

/** Guinndex can date a page read. Keep its day internal only for the matching pin. */
export function basePintDisplayDay(rows: readonly UkPriceBundleRow[], priceGbp: number, day: string | null) {
  // The shard alone has the amount and day, but no source to vouch for the day.
  if (!day || rows.length === 0) return null;
  // Match the stored amount and London day. A newer drink may now lead the
  // menu. A tie on both values cannot rule out the directory as the source.
  const internal = rows.some((row) => row.publisher === GUINNDEX_PUBLISHER &&
    row.lane === "listing-site" && row.standing === "listed" && row.priceGbp === priceGbp &&
    listedBeerPintRow(row) && priceRowReadDay({ scraped_at_values: row.observedAt }) === day);
  return internal ? null : day;
}
