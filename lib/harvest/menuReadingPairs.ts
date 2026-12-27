import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { bundleDrinkFieldsFromPrintedName } from "@/lib/bundleDrinkFields";
import { isCategoryQuarantined, isValidUkPriceBundleRow, ukPriceBundleCollectKey, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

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

function reviewedPairs(): MenuReadingPair[] {
  const file = path.join(process.cwd(), "data/uk_prices/reviewed_menu_readings.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
}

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

/** Apply after venue resolution and row validation, before estimating or adding directories.
 * Both source readings stay in the ledgers. A missing replacement leaves the old row alone. */
export function removeRepeatedMenuReadings(
  held: Map<string, UkPriceBundleRow>,
  reviews: readonly MenuReadingPair[] = reviewedPairs(),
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
