import type { UkPriceBundleRow } from "../../lib/ukPriceBundle.ts";

export declare function ownReadingKey(venueId: string, category: string): string;
export declare function listingReadingKey(row: UkPriceBundleRow): string;

export declare function ownReadingDays(
  heldRows: Iterable<UkPriceBundleRow>,
  curatedDays: ReadonlyMap<string, string>,
): Map<string, string>;

export declare function pricesAPin(row: UkPriceBundleRow): boolean;

export declare function pinnedReadingKeys(
  heldRows: Iterable<UkPriceBundleRow>,
  curatedPinned: Iterable<string>,
): Set<string>;
