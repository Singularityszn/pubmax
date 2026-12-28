// A pub's short stock list: what it holds, the level it wants to hold (par),
// every change to it and what to order to get back to par. Pure.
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
export const isLineKey = (key: unknown): key is string => typeof key === "string" && key.length >= 3 && key.length <= 170;
const NOTE_MAX = 120;
/** How many of a line's newest moves a pub reads. */
export const STOCK_MOVES_SHOWN = 50;

export type StockLineInput = { name: string; supplier: string; pack: string; parTenths: number; tied: boolean };
export type StockLine = StockLineInput & {
  id: string;
  /** The last count. */
  countTenths: number | null;
  countedAt: string | null;
  /** What the line holds now, in whole tenths. Null before its first count. */
  onHandTenths: number | null;
  /** The line's newest move, which a count from the screen names. Zero when nothing has moved. */
  lastMove: number;
};

export type StockMoveKind = "count" | "delivery" | "waste" | "sale" | "correction";
/**
 * A change to what a line holds, other than a count. `tenths` is the change:
 * a delivery adds, waste takes away, and a correction does either. A sale
 * takes away, and A SALE ABOVE ZERO IS A RETURNED SALE: a drink that came off
 * a tab. A sale may be a part of a tenth, to six places, as the table holds
 * it. A SALE NEVER MAKES A MANUAL COUNT STALE (`count` in lib/pubStockStore.ts), so
 * book a tab's drinks, and its put-backs, as sales and as nothing else.
 *
 * `key` NAMES THE ATTEMPT: 8 to 120 letters, digits and `:._-`. A line books
 * one move for a key, so the same key goes on every retry and a move sent
 * twice is booked once. A changed move is a new attempt and needs a new key.
 */
export type StockMove = {
  lineKey: string;
  /** The exact line, when the caller holds its id: it gets the move only while it is still the product and pack of `lineKey`. Without it the move goes to the pub's line of `lineKey`. */
  lineId?: string;
  kind: Exclude<StockMoveKind, "count">;
  tenths: number;
  key: string;
  orderId?: string;
  note?: string;
};
/** A move as the pub reads it back. For a count, `tenths` is the amount counted. */
export type StockMoveRecord = { id: string; kind: StockMoveKind; tenths: number; orderId: string | null; note: string | null; at: string };
export type BusinessStock = {
  /** False until the stock table exists. */
  ready: boolean;
  /** False until the record of deliveries, waste and sales exists (migration 0344). The list and its counts work without it. */
  record: boolean;
  lines: StockLine[];
  /** Products on the pub's confirmed invoices that its list does not hold yet. */
  fromInvoices: number;
};

/** The same product in the same pack is one line. */
export const stockLineKey = productKey;

/** The newest move a screen read for a line, or null when it is not one. */
export function cleanSeenMove(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ATTEMPT_KEY = /^[A-Za-z0-9:._-]{8,120}$/;
/** A count's key starts `count:`, and no other move's does, as the table says. */
const COUNT_KEY = /^count:[A-Za-z0-9._-]{8,114}$/;

/** The key of one attempt to save a count, or null when it is not one. A line books a count once for each key. */
export function cleanCountAttempt(value: unknown): string | null {
  return typeof value === "string" && COUNT_KEY.test(value) ? value : null;
}
/** A move holds six decimals of a tenth, as `pub_stock_moves.tenths` does. */
const MOVE_PLACES = 1_000_000;

/** A key that names one attempt to save something, or null when it is not one. The migrations hold the same shape. */
export function cleanAttemptKey(value: unknown): string | null {
  return typeof value === "string" && ATTEMPT_KEY.test(value) ? value : null;
}
const SIGN_OF: Record<StockMove["kind"], (tenths: number) => boolean> = {
  delivery: (tenths) => tenths > 0,
  waste: (tenths) => tenths < 0,
  sale: (tenths) => tenths !== 0,
  correction: (tenths) => tenths !== 0,
};

/** The one move a store may hold, or null when a part of it is wrong. */
export function cleanStockMove(raw: StockMove): StockMove | null {
  const tenths = Math.round(raw.tenths * MOVE_PLACES) / MOVE_PLACES;
  const note = raw.note === undefined ? undefined : cleanText(raw.note, NOTE_MAX);
  if (!isLineKey(raw.lineKey)) return null;
  if (!Number.isFinite(tenths) || Math.abs(tenths) > STOCK_TENTHS_MAX || !SIGN_OF[raw.kind]?.(tenths)) return null;
  if (raw.orderId !== undefined && (raw.kind !== "delivery" || !UUID.test(raw.orderId))) return null;
  if (cleanAttemptKey(raw.key) === null || (raw.lineId !== undefined && !UUID.test(raw.lineId))) return null;
  // An `order:` key is the delivery of that order and of no other move, as the table says. A `count:` key is a count's.
  if (raw.orderId === undefined ? raw.key.startsWith("order:") : raw.key !== `order:${raw.orderId}`) return null;
  if (raw.key.startsWith("count:")) return null;
  return {
    lineKey: raw.lineKey, kind: raw.kind, tenths, key: raw.key,
    ...(raw.lineId ? { lineId: raw.lineId } : {}), ...(raw.orderId ? { orderId: raw.orderId } : {}), ...(note ? { note } : {}),
  };
}

/**
 * A delivery or waste the pub records by hand: `tenths` is the whole tenths that arrived or were lost, and `key` names
 * the attempt. A key that starts `order:`, `tab:` or `count:` belongs to an order's delivery, a tab's sale or a count,
 * so a hand move never takes one: it would stop that delivery, that sale or that count from being booked.
 */
export function handStockMove(line: { id: string; lineKey: string }, raw: unknown): StockMove | null {
  const { kind, tenths, note, key } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const amount = cleanStockTenths(tenths, 1);
  if ((kind !== "delivery" && kind !== "waste") || amount === null || (note !== undefined && typeof note !== "string")) return null;
  if (typeof key !== "string" || /^(order|tab|count):/.test(key)) return null;
  return cleanStockMove({ lineKey: line.lineKey, lineId: line.id, kind, tenths: kind === "waste" ? -amount : amount, key, ...(note ? { note } : {}) });
}

/** The sum of a line's moves after its last count, to the six decimals a move holds. `moves` are oldest first. */
export function movedSinceCount(moves: readonly Pick<StockMoveRecord, "kind" | "tenths">[]): number {
  const sum = moves.slice(moves.findLastIndex((move) => move.kind === "count") + 1).reduce((total, move) => total + move.tenths, 0);
  return Math.round(sum * MOVE_PLACES) / MOVE_PLACES;
}

/**
 * WHAT A LINE HOLDS NOW: its last count plus the moves after that count, in
 * whole tenths and never under zero. A line with no count stays not counted.
 * THIS IS THE ONE PLACE THAT ROUNDS FOR THE SCREEN. A move may be a part of a
 * tenth. Every figure a screen gets (`onHandTenths` on a line) is a whole
 * tenth, so a count, which is whole tenths, is compared with a whole tenth.
 */
export function onHandTenths(countTenths: number | null, moved: number): number | null {
  return countTenths === null ? null : Math.max(0, Math.round(countTenths + moved));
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

/**
 * Whole packs that bring what a line holds back to par. Null before its first count.
 * A server from before the record of moves sends no `onHandTenths`: the line then holds its last count.
 */
export function packsToOrder(line: Pick<StockLine, "parTenths" | "countTenths"> & { onHandTenths?: number | null }): number | null {
  const held = line.onHandTenths ?? line.countTenths ?? null;
  return held === null ? null : Math.max(0, Math.ceil((line.parTenths - held) / 10));
}

export type OrderDraft = {
  /** The supplier, or null for the lines the pub must buy from its landlord. */
  supplier: string | null;
  items: { id: string; name: string; pack: string; packs: number }[];
  /** The message the pub sends. Plain text. */
  message: string;
};

export function orderMessage(pubName: string, items: readonly { packs: number; name: string; pack: string }[]): string {
  return [`Order from ${pubName}`, "", ...items.map((item) => `${item.packs} x ${item.name}, ${item.pack}`)].join("\n");
}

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
      message: orderMessage(pubName, items),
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
