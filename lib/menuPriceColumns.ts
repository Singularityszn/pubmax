import { isValidUkPriceBundleRow, isCategoryQuarantined, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";

// Earlier operator captures recorded numbered columns without a menu flag.
// Only a complete sequence from one reading can recover the missing context.
function completeOperatorColumns(rows: readonly UkPriceBundleRow[]): Set<UkPriceBundleRow> {
  const groups = new Map<string, UkPriceBundleRow[]>();
  for (const row of rows) {
    if (row.priceColumn === undefined || row.lane !== "site-harvest") continue;
    const key = JSON.stringify([row.venueId, row.category, row.drinkLabel, row.publisher, row.sourceUrl, row.observedAt]);
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  const reviewed = new Set<UkPriceBundleRow>();
  for (const group of groups.values()) {
    if (group.length < 2 || group.some((row) => !isValidUkPriceBundleRow(row) || isCategoryQuarantined(row))) continue;
    const positions = new Set(group.map((row) => row.priceColumn));
    if (positions.size !== group.length || group.some((row) => row.priceColumn! > group.length)) continue;
    for (const row of group) reviewed.add(row);
  }
  return reviewed;
}

export function operatorColumnsForDisplay(rows: readonly UkPriceBundleRow[]): readonly UkPriceBundleRow[] {
  if (!rows.some((row) => row.priceColumn !== undefined && !row.menuOnly)) return rows;
  const reviewed = completeOperatorColumns(rows);
  return rows.map((row) => reviewed.has(row) && !row.menuOnly ? { ...row, menuOnly: true } : row);
}

type Quote = UkPriceBundleRow | DrinkPriceUpdate;

function sameAmountKey(row: Quote): string {
  const [name, url] = "drinkName" in row ? [row.drinkName, row.source.url] : [row.drinkLabel, row.sourceUrl];
  return JSON.stringify(["venueId" in row ? row.venueId : null, row.category, name, url, row.priceGbp]);
}

// A first column can repeat a previous menu's only recorded amount.
// Never remove another measure or a price from a different venue or source.
export function withoutEarlierMenuCopies(rows: readonly UkPriceBundleRow[]): readonly UkPriceBundleRow[] {
  if (!rows.some((row) => row.priceColumn === 1)) return rows;
  const first = new Map<string, number>();
  for (const row of completeOperatorColumns(rows)) {
    if (row.priceColumn !== 1) continue;
    const key = sameAmountKey(row);
    first.set(key, Math.max(first.get(key) ?? -Infinity, Date.parse(row.observedAt)));
  }
  return rows.filter((row) => {
    if (row.lane !== "drink-price-update" || row.servingSize || !row.drinkLabel) return true;
    const newer = first.get(sameAmountKey(row));
    return newer === undefined || !(newer > Date.parse(row.observedAt));
  });
}

// During a venue lookup the address key and the reviewed map ID can both
// bring back the original unmeasured update. Keep the original rating key.
export function combineVenueMenuUpdates(rows: DrinkPriceUpdate[]): DrinkPriceUpdate[] {
  const first = new Map<string, DrinkPriceUpdate>();
  for (const row of rows) {
    if (!row.menuOnly || row.priceColumn !== 1) continue;
    const key = sameAmountKey(row);
    const prior = first.get(key);
    if (!prior || Date.parse(row.observedAt) > Date.parse(prior.observedAt)) first.set(key, row);
  }
  if (!first.size) return rows;
  const originalKeys = new Map<DrinkPriceUpdate, string>();
  const kept = rows.filter((row) => {
    if (row.servingSize || row.itemId || row.lane !== "publisher") return true;
    const newer = first.get(sameAmountKey(row));
    if (!newer || !(Date.parse(newer.observedAt) > Date.parse(row.observedAt))) return true;
    // An earlier pass may already have restored the original rating key.
    if (newer.itemId && !originalKeys.has(newer)) originalKeys.set(newer, row.venueKey);
    return false;
  });
  return kept.map((row) => {
    const venueKey = originalKeys.get(row);
    return venueKey ? { ...row, venueKey, itemId: undefined } : row;
  });
}
