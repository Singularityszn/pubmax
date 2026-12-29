import { isBranchBeerMenu, isTapBoardCategory } from "@/lib/branchPriceSource";
import { observationOrderOf } from "@/lib/priceObservationDate";
import { isListedMenuRow, isValidUkPriceBundleRow, isCategoryQuarantined, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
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

// PubWatch can quote only the first wine price on a menu. If the newer
// operator list gives the same amount in a complete set of columns, show it
// once. Keep measured glasses, other readings and the original source rows.
function withoutRepeatedWinePrices(
  rows: readonly UkPriceBundleRow[], columns: ReadonlySet<UkPriceBundleRow>,
): readonly UkPriceBundleRow[] {
  if (!columns.size) return rows;
  const first = new Map<string, number>();
  const key = (row: UkPriceBundleRow) => JSON.stringify([row.venueId, row.drinkLabel, row.priceGbp]);
  for (const row of columns) {
    if (row.category !== "wine" || row.priceColumn !== 1 || !row.menuOnly || !isListedMenuRow(row)) continue;
    const id = key(row);
    first.set(id, Math.max(first.get(id) ?? -Infinity, Date.parse(row.observedAt)));
  }
  if (!first.size) return rows;
  return rows.filter((row) => {
    if (row.category !== "wine" || row.servingSize || row.priceColumn !== undefined || !row.drinkLabel) return true;
    if (row.lane !== "listing-site" || row.publisher !== "PubWatch UK" || !row.sourceUrl?.startsWith("https://pubwatchuk.co.uk/")) return true;
    const newer = first.get(key(row));
    return newer === undefined || !(newer > Date.parse(row.observedAt));
  });
}

export function operatorColumnsForDisplay(rows: readonly UkPriceBundleRow[]): readonly UkPriceBundleRow[] {
  if (!rows.some((row) => row.priceColumn !== undefined && (!row.menuOnly || row.category === "wine"))) return rows;
  const reviewed = completeOperatorColumns(rows);
  return withoutRepeatedWinePrices(rows, reviewed).map((row) =>
    reviewed.has(row) && !row.menuOnly ? { ...row, menuOnly: true } : row);
}

type Quote = UkPriceBundleRow | DrinkPriceUpdate;

function branchReading(row: Quote, now: number) {
  if (!isTapBoardCategory(row.category) || row.priceColumn !== undefined ||
      !row.servingSize || /^(unknown|not stated)$/i.test(row.servingSize)) return null;
  const update = "drinkName" in row;
  const name = update ? row.drinkName : row.drinkLabel;
  const publisher = update ? row.source.label : row.publisher;
  const url = update ? row.source.url : row.sourceUrl;
  if (!name?.trim() || !url || (update ? row.lane !== "publisher" : row.standing !== "listed")) return null;
  const board = publisher === "realalefinder.com" && /^https:\/\/www\.realalefinder\.com\/beerboard\/\?[a-z0-9-]+$/.test(url);
  if (!board && (publisher !== "Pintchecker" || !isBranchBeerMenu(url, publisher))) return null;
  if (!update && row.lane !== (board ? "site-harvest" : "listing-site")) return null;
  const time = observationOrderOf(row.observedAt, now);
  if (!Number.isFinite(time)) return null;
  const key = JSON.stringify([update ? row.venueKey : row.venueId, row.category, name.trim().toLowerCase(), row.servingSize.toLowerCase()]);
  return { key, time, board };
}

// Keep both receipts in the source bundle. A branch menu can replace the
// same drink on an earlier tap board, never a different size or a pub report.
export function currentBranchServings<T extends Quote>(rows: readonly T[], now = Date.now()): readonly T[] {
  if (!rows.some(row => ("drinkName" in row ? row.source.label : row.publisher) === "Pintchecker")) return rows;
  const boards = new Map<string, number>();
  const menus = new Map<string, number>();
  const readings = new Map<T, NonNullable<ReturnType<typeof branchReading>>>();
  for (const row of rows) {
    const reading = branchReading(row, now);
    if (!reading) continue;
    readings.set(row, reading);
    const { key, time, board } = reading;
    if (!board && row.menuOnly) continue;
    const latest = board ? boards : menus;
    latest.set(key, Math.max(latest.get(key) ?? -Infinity, time));
  }
  if (!boards.size) return rows;
  return rows.filter(row => {
    const reading = readings.get(row);
    if (!reading) return true;
    if (reading.board) return (menus.get(reading.key) ?? -Infinity) <= reading.time;
    const board = boards.get(reading.key);
    return board === undefined || (!row.menuOnly && reading.time > board);
  });
}

function sameAmountKey(row: Quote): string {
  const [name, url] = "drinkName" in row ? [row.drinkName, row.source.url] : [row.drinkLabel, row.sourceUrl];
  return JSON.stringify(["venueId" in row ? row.venueId : null, row.category, name, url, row.priceGbp]);
}

// A first column can repeat a previous menu's only recorded amount.
// A numbered column can only replace a copy from the same venue and source.
export function withoutEarlierMenuCopies(prices: readonly UkPriceBundleRow[]): readonly UkPriceBundleRow[] {
  const rows = currentBranchServings(prices);
  if (!rows.some((row) => row.priceColumn === 1)) return rows;
  const columns = completeOperatorColumns(rows);
  const first = new Map<string, number>();
  for (const row of columns) {
    if (row.priceColumn !== 1) continue;
    const key = sameAmountKey(row);
    first.set(key, Math.max(first.get(key) ?? -Infinity, Date.parse(row.observedAt)));
  }
  return withoutRepeatedWinePrices(rows, columns).filter((row) => {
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
