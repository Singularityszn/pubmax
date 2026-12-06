import type { UkPriceBundleRow } from "../../lib/ukPriceBundle.ts";

export declare function ownReadingKey(venueId: string, category: string): string;

export declare function ownReadingDays(
  heldRows: Iterable<UkPriceBundleRow>,
  curatedDays: ReadonlyMap<string, string>,
): Map<string, string>;

export declare function pricesAPin(row: UkPriceBundleRow, now: number): boolean;

export declare function pinnedReadingKeys(
  heldRows: Iterable<UkPriceBundleRow>,
  curatedPinned: Iterable<string>,
  now: number,
): Set<string>;
