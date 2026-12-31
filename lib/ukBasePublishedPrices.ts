import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { GUINNDEX_PUBLISHER } from "@/lib/harvest/guinndex";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
import { listedBeerPintRow } from "@/lib/beerPintServing";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { stableVenueIdFromKey, venueCoordsGroupingKey } from "@/lib/venues";
import { BUNDLE_DEFAULT_CATEGORY, isListedMenuRow, strongestBundleRow, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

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

function canDisplayPintDay(row: UkPriceBundleRow) {
  const publisher = row.publisher?.trim().toLowerCase();
  const directory = GUINNDEX_PUBLISHER.toLowerCase();
  if (publisher === directory || publisher === directory + " uk") return false;
  if (!row.sourceUrl || !URL.canParse(row.sourceUrl)) return false;
  const host = new URL(row.sourceUrl).hostname;
  return !/(^|\.)guinndex\.co\.uk\.?$/.test(host);
}

/** Show a day only when a listed pint supports the pin and the source permits it. */
export function basePintDisplayDay(rows: readonly UkPriceBundleRow[], priceGbp: number, day: string | null) {
  if (!day) return null;
  // The shard stores only amount and London day. Check all ties, even if
  // another drink now leads the menu. A directory read is not a price date.
  const pence = Math.round(priceGbp * 100);
  const matches = rows.filter((row) => Math.round(row.priceGbp * 100) === pence &&
    priceRowReadDay({ scraped_at_values: row.observedAt }) === day &&
    isListedMenuRow(row) && currentBaseListedPint([row]));
  return matches.length && matches.every(canDisplayPintDay) ? day : null;
}

/** Require both the original menu and the shard builder's sources to support the date. */
export function basePintDayReader(pub: UkBasePub, menu: readonly UkPriceBundleRow[],
  byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]> | undefined) {
  const sourceName = pub.unnamed ? "" : pub.sourceName ?? pub.name;
  const pin = byVenue ? ukBasePriceRows({ ...pub, sourceName }, (id) => byVenue.get(id) ?? []) : menu;
  return (amount: number, day: string | null) => {
    const supported = basePintDisplayDay(menu, amount, day);
    return pin === menu ? supported : basePintDisplayDay(pin, amount, supported);
  };
}
