// A pub's short stock list: what it holds, the level it wants to hold (par)
// and what to order to get back there. Pure.
//
// AMOUNTS ARE PACKS IN TENTHS: 25 is two and a half packs. An order is whole
// packs. The list is the pub's private data, and we only draft the message:
// the pub sends it.

import { productKey } from "@/lib/pubCosts";
import { cleanText } from "@/lib/textClean";

export const STOCK_LINES_MAX = 150;
export const STOCK_TENTHS_MAX = 9990;
const NAME_MAX = 120;
const SUPPLIER_MAX = 80;
const PACK_MAX = 40;

export type StockLineInput = { name: string; supplier: string; pack: string; parTenths: number; tied: boolean };
export type StockLine = StockLineInput & { id: string; countTenths: number | null; countedAt: string | null };
export type BusinessStock = {
  /** False until the stock table exists. */
  ready: boolean;
  lines: StockLine[];
  /** Products on the pub's confirmed invoices that its list does not hold yet. */
  fromInvoices: number;
};

/** The same product in the same pack is one line. */
export const stockLineKey = productKey;

/** A whole number of tenths from `min` up, or null. */
export function cleanStockTenths(value: unknown, min: 0 | 1): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= STOCK_TENTHS_MAX ? value : null;
}

/** The one line a store may hold, or null when a part of it is missing. */
export function cleanStockLine(raw: unknown): StockLineInput | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const name = cleanText(row.name, NAME_MAX);
  const supplier = cleanText(row.supplier, SUPPLIER_MAX);
  const pack = cleanText(row.pack, PACK_MAX);
  const parTenths = cleanStockTenths(row.parTenths, 1);
  if (!name || !supplier || !pack || parTenths === null || typeof row.tied !== "boolean") return null;
  return { name, supplier, pack, parTenths, tied: row.tied };
}

/** "2" or "2.5". */
export function formatTenths(tenths: number): string {
  return tenths % 10 === 0 ? String(tenths / 10) : (tenths / 10).toFixed(1);
}

/** What a typed amount of packs means in tenths: "2", "2.5" or "0.5". Null when it is not one. */
export function readTypedTenths(typed: string): number | null {
  const match = /^(\d{1,3})(?:[.,](\d))?$/.exec(typed.trim());
  return match ? cleanStockTenths(Number(match[1]) * 10 + Number(match[2] ?? 0), 0) : null;
}

/** Whole packs that bring a counted line back to par. Null before its first count. */
export function packsToOrder(line: Pick<StockLine, "parTenths" | "countTenths">): number | null {
  if (line.countTenths === null) return null;
  return Math.max(0, Math.ceil((line.parTenths - line.countTenths) / 10));
}

export type OrderDraft = {
  /** The supplier, or null for the lines the pub must buy from its landlord. */
  supplier: string | null;
  items: { id: string; name: string; pack: string; packs: number }[];
  /** The message the pub sends. Plain text. */
  message: string;
};

/**
 * One draft for each supplier with a line under par, in supplier order, then
 * one for the landlord's lines. A tied line never joins a supplier's draft.
 */
export function orderDrafts(lines: readonly StockLine[], pubName: string): OrderDraft[] {
  const groups = new Map<string, { supplier: string | null; items: OrderDraft["items"] }>();
  for (const line of lines) {
    const packs = packsToOrder(line);
    if (!packs) continue;
    const key = line.tied ? "" : line.supplier.trim().toLowerCase();
    const group = groups.get(key) ?? { supplier: line.tied ? null : line.supplier, items: [] };
    group.items.push({ id: line.id, name: line.name, pack: line.pack, packs });
    groups.set(key, group);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map(([, { supplier, items }]) => ({
      supplier,
      items,
      message: [`Order from ${pubName}`, "", ...items.map((item) => `${item.packs} x ${item.name}, ${item.pack}`)].join("\n"),
    }));
}

/** The lines to start a list from confirmed invoice products the list does not hold. Par starts at one pack. */
export function stockLinesFromCosts(
  products: readonly { product: string; pack: string; supplier: string }[],
  held: readonly Pick<StockLine, "name" | "pack">[],
): StockLineInput[] {
  const have = new Set(held.map((line) => stockLineKey(line.name, line.pack)));
  const fresh: StockLineInput[] = [];
  for (const { product, pack, supplier } of products) {
    const key = stockLineKey(product, pack);
    if (have.has(key)) continue;
    have.add(key);
    fresh.push({ name: product, supplier, pack, parTenths: 10, tied: false });
  }
  return fresh;
}
