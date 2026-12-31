import { bundleDrinkFieldsFromPrintedName } from "@/lib/bundleDrinkFields";
import { isCategoryQuarantined, isListedMenuRow, isValidUkPriceBundleRow, ukPriceBundleCollectKey, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

type PrintedItem = {
  category: string;
  drinkLabel: string;
  servingSize?: string;
  menuOnly?: true;
};

export type MenuReadingPair = {
  venueId: string;
  sourceUrl: string;
  earlier: string;
  later: string;
  drinks: {
    priceGbp: number;
    before: PrintedItem;
    after: PrintedItem;
    correction?: Partial<Pick<PrintedItem, "drinkLabel" | "category" | "servingSize">>;
  }[];
};

function matchingKey(
  held: ReadonlyMap<string, UkPriceBundleRow>,
  { venueId, sourceUrl }: MenuReadingPair,
  item: PrintedItem,
  observedAt: string,
  priceGbp: number,
): string | null {
  const key = ukPriceBundleCollectKey({ ...item, venueId, lane: "site-harvest" });
  const row = held.get(key);
  // The collect key normalises text. A review applies only to these two exact readings.
  if (!row || row.standing !== "listed" || row.priceColumn !== undefined || row.menuOnly !== item.menuOnly ||
      row.drinkLabel !== item.drinkLabel || row.servingSize !== item.servingSize ||
      row.sourceUrl !== sourceUrl || row.observedAt !== observedAt || row.priceGbp !== priceGbp) return null;
  return key;
}

type PricedItem = PrintedItem & { priceGbp: number; priceColumn?: number };

export type MenuReadingGroup = Pick<MenuReadingPair, "venueId" | "sourceUrl" | "earlier" | "later"> & {
  publisher: string;
  before: PricedItem;
  after: PricedItem[];
};

function exactMenuKey(
  held: ReadonlyMap<string, UkPriceBundleRow>,
  { venueId, sourceUrl, publisher }: MenuReadingGroup,
  item: PricedItem,
  observedAt: string,
): string | null {
  const key = ukPriceBundleCollectKey({ ...item, venueId, lane: "site-harvest" });
  const row = held.get(key);
  if (!row || row.lane !== "site-harvest" || row.standing !== "listed" || row.venueId !== venueId ||
      row.sourceUrl !== sourceUrl || row.publisher !== publisher || row.observedAt !== observedAt ||
      row.category !== item.category || row.drinkLabel !== item.drinkLabel || row.priceGbp !== item.priceGbp ||
      row.servingSize !== item.servingSize || row.priceColumn !== item.priceColumn || row.menuOnly !== item.menuOnly ||
      row.assumedPint || row.printedStyle !== undefined || row.abv !== undefined) return null;
  return key;
}

/** A heading or label fragment can refer to several drinks. Keep the source
 * reading until every named option is available. Never assign it to a drink. */
export function removeReplacedMenuGroups(held: Map<string, UkPriceBundleRow>, groups: readonly MenuReadingGroup[]): void {
  for (const group of groups) {
    const { before, after, earlier, later } = group;
    if (!after.length || !(Date.parse(earlier) <= Date.parse(later))) continue;
    const oldKey = exactMenuKey(held, group, before, earlier);
    if (!oldKey) continue;
    const keys = new Set<string>();
    const complete = after.every((item) => {
      const key = exactMenuKey(held, group, item, later);
      if (!key || key === oldKey || !item.menuOnly || keys.has(key)) return false;
      const reading = held.get(key);
      if (!reading || !isListedMenuRow(reading)) return false;
      keys.add(key);
      return true;
    });
    if (complete) held.delete(oldKey);
  }
}

/** Apply after venue resolution and row validation, before estimating or adding directories.
 * Both source readings stay in the ledgers. A missing replacement leaves the old row alone. */
export function removeRepeatedMenuReadings(
  held: Map<string, UkPriceBundleRow>,
  reviews: readonly MenuReadingPair[],
): void {
  for (const review of reviews) {
    if (!(Date.parse(review.earlier) < Date.parse(review.later))) continue;
    for (const { before, after, priceGbp, correction } of review.drinks) {
      const oldKey = matchingKey(held, review, before, review.earlier, priceGbp);
      const newKey = matchingKey(held, review, after, review.later, priceGbp);
      if (!oldKey || !newKey || oldKey === newKey) continue;
      if (correction) {
        // For example, the glass and bottle can share a heading that includes the bottle volume.
        const row = { ...held.get(newKey)! };
        if (correction.category !== undefined) row.category = correction.category;
        if (correction.servingSize !== undefined) row.servingSize = correction.servingSize;
        delete row.drinkSubtype;
        const fields = bundleDrinkFieldsFromPrintedName(correction.drinkLabel ?? row.drinkLabel, row.category);
        if (!fields.drinkLabel) continue;
        Object.assign(row, fields);
        if (!isValidUkPriceBundleRow(row) || isCategoryQuarantined(row)) continue;
        const key = ukPriceBundleCollectKey(row);
        if (key !== oldKey && key !== newKey && held.has(key)) continue;
        held.delete(newKey);
        held.delete(oldKey);
        held.set(key, row);
        continue;
      }
      held.delete(oldKey);
    }
  }
}
