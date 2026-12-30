// A pub's orders to its suppliers: saved, sent, then received or cancelled.
// Pure. We never contact a supplier: the pub sends each order itself.
//
// AMOUNTS ARE WHOLE PACKS. A received pack adds ten tenths to the stock record.

import { cleanText } from "@/lib/textClean";

/** How many orders a pub may hold that are not received or cancelled. */
export const SUPPLIER_ORDERS_OPEN_MAX = 20;
/** How many received or cancelled orders a pub reads, newest first. */
export const SUPPLIER_ORDERS_CLOSED_SHOWN = 20;
export const ORDER_LINES_MAX = 60;
export const ORDER_PACKS_MAX = 999;
const SUPPLIER_MAX = 80;

export type SupplierPrice = { key: string; supplier: string; quantity: number; costPence: number; invoiceDate: string };
export type OrderStatus = "draft" | "sent" | "received" | "cancelled";
/** `received` is null until the order is received. */
export type OrderLine = { lineKey: string; name: string; pack: string; ordered: number; received: number | null };
export type SupplierOrder = {
  id: string;
  /** Null for the lines the pub must buy from its landlord. */
  supplier: string | null;
  status: OrderStatus;
  lines: OrderLine[];
  /** Goes up by one with each change of status. A change names the revision it read. */
  revision: number;
  createdAt: string;
  sentAt: string | null;
  closedAt: string | null;
};
export type BusinessOrders = {
  /** False until the orders table exists. */
  ready: boolean;
  /** Open orders first, then the newest closed ones. */
  orders: SupplierOrder[];
};

/** THE ONE TABLE OF MOVES. Migration 0346 holds the same table in `move_pub_supplier_order`. */
const MOVES: Record<OrderStatus, readonly OrderStatus[]> = {
  draft: ["sent", "received", "cancelled"],
  sent: ["received", "cancelled"],
  received: [],
  cancelled: [],
};

export function canMoveOrder(from: OrderStatus, to: OrderStatus): boolean {
  return MOVES[from].includes(to);
}

export const isOpenOrder = (status: OrderStatus): boolean => MOVES[status].length > 0;

/** The revision a change names, or null when it is not one the database can hold. */
export function cleanOrderRevision(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 2_147_483_647 ? value : null;
}

const wholePacks = (value: unknown, min: 0 | 1): number | null =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= ORDER_PACKS_MAX ? value : null;

/** The supplier an order names: null for the landlord, undefined when it is not one. */
export function cleanOrderSupplier(raw: unknown): string | null | undefined {
  if (raw === null) return null;
  return cleanText(raw, SUPPLIER_MAX) || undefined;
}

/** The lines a new order asks for, as { id, packs, lineKey? } with a stock line's id, each line once. Null when a part is wrong. */
export function cleanOrderRequest(raw: unknown): { id: string; packs: number; lineKey?: string }[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > ORDER_LINES_MAX) return null;
  const asked: { id: string; packs: number; lineKey?: string }[] = [];
  for (const row of raw) {
    const { id, packs, lineKey } = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
    const whole = wholePacks(packs, 1);
    if (typeof id !== "string" || whole === null || asked.some((line) => line.id === id)) return null;
    if (lineKey !== undefined && (typeof lineKey !== "string" || !lineKey)) return null;
    asked.push({ id, packs: whole, lineKey });
  }
  return asked;
}

/** The packs that arrived, by line key, from a list of { lineKey, packs }. Null when a part is wrong. */
export function cleanReceived(raw: unknown): Record<string, number> | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > ORDER_LINES_MAX) return null;
  const received: Record<string, number> = Object.create(null);
  for (const row of raw) {
    const { lineKey, packs } = (row && typeof row === "object" ? row : {}) as Record<string, unknown>;
    const whole = wholePacks(packs, 0);
    if (typeof lineKey !== "string" || !lineKey || whole === null || Object.hasOwn(received, lineKey)) return null;
    received[lineKey] = whole;
  }
  return received;
}

/** True when `received` names every line of the order and nothing else. */
function receivesEveryLine(order: Pick<SupplierOrder, "lines">, received: Record<string, number>): boolean {
  return Object.keys(received).length === order.lines.length && order.lines.every((line) => Object.hasOwn(received, line.lineKey));
}

/** Decide the whole change before booking stock. A repeat has no work left to do. */
export function orderTransition(
  order: SupplierOrder, to: OrderStatus, revision: number, received: Record<string, number> | undefined, now: string,
): { kind: "saved" | "conflict" | "invalid" } | { kind: "change"; next: SupplierOrder } {
  const lines = to !== "received" ? order.lines
    : received && receivesEveryLine(order, received) ? order.lines.map((line) => ({ ...line, received: received[line.lineKey]! })) : null;
  if (order.status === to && order.revision - 1 === revision && lines
    && lines.every((line, index) => line.received === order.lines[index]?.received)) return { kind: "saved" };
  if (order.revision !== revision || !canMoveOrder(order.status, to)) return { kind: "conflict" };
  if (!lines) return { kind: "invalid" };
  return { kind: "change", next: {
    ...order, lines, status: to, revision: revision + 1, sentAt: to === "sent" ? now : order.sentAt, closedAt: to === "sent" ? null : now,
  } };
}
