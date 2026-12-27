// A pub's orders to its suppliers - dual backend (process memory + Supabase,
// migration 0342). Browser roles hold no grant, so every read and write comes
// through a route that has checked the caller runs the pub.
//
// A read answers only orders written by the pub's verified operators right now
// (lib/pubRows.server.ts), so a later operator never reads an earlier one's orders.
//
// The status of an order changes in one place: `move`. In the database that is
// `move_pub_supplier_order`, which checks the status and the revision under a
// row lock. Receiving an order adds its deliveries to the stock record in the
// same transaction.
//
// Every method THROWS on a hard failure. `ordersNotReady` says when the throw
// means the table or a function is not there yet.

import "server-only";

import { randomUUID } from "crypto";

import {
  canMoveOrder, isOpenOrder, receivesEveryLine, SUPPLIER_ORDERS_CLOSED_SHOWN, SUPPLIER_ORDERS_OPEN_MAX,
  type OrderLine, type OrderStatus, type SupplierOrder,
} from "@/lib/pubOrders";
import { pubRows, visible } from "@/lib/pubRows.server";
import { pubStockStore } from "@/lib/pubStockStore";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";

export type OrderChange = "saved" | "missing" | "conflict" | "invalid";
type NewLine = Omit<OrderLine, "received">;

export type PubOrdersStore = {
  /** Open orders, newest first, then the newest closed ones. */
  list(venueId: string): Promise<SupplierOrder[]>;
  /** Saves a draft order and answers its id. Null when the pub holds SUPPLIER_ORDERS_OPEN_MAX open orders. */
  create(venueId: string, accountId: string, supplier: string | null, lines: readonly NewLine[]): Promise<string | null>;
  /**
   * Moves an order to `to` when it is at `revision` and may move that way.
   * To receive, `received` holds the packs that arrived for every line.
   */
  move(venueId: string, accountId: string, id: string, to: OrderStatus, revision: number, received?: Record<string, number>): Promise<OrderChange>;
};

const missingTable = missingTables("pub_supplier_orders");
/** True when a store error means migration 0342 is not applied yet. */
export const ordersNotReady = (error: unknown): boolean => missingTable(error) || isMissingDatabaseFunction(error);

const newestFirst = (a: SupplierOrder, b: SupplierOrder) => b.createdAt.localeCompare(a.createdAt);
/** Open orders first, each group newest first, with at most SUPPLIER_ORDERS_CLOSED_SHOWN closed ones. */
function shown(orders: readonly SupplierOrder[]): SupplierOrder[] {
  return [
    ...orders.filter((order) => isOpenOrder(order.status)).sort(newestFirst),
    ...orders.filter((order) => !isOpenOrder(order.status)).sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? "")).slice(0, SUPPLIER_ORDERS_CLOSED_SHOWN),
  ];
}

// ── Memory ───────────────────────────────────────────────────────────────────
type Held = SupplierOrder & { venueId: string; writtenBy: string };
let held: Held[] = [];

async function seenOrders(venueId: string): Promise<Held[]> {
  const { ids, writers } = await pubRows(venueId);
  return held.filter((row) => ids.includes(row.venueId) && writers.includes(row.writtenBy));
}

const memoryStore: PubOrdersStore = {
  async list(venueId) {
    return shown((await seenOrders(venueId)).map(({ id, supplier, status, lines, revision, createdAt, sentAt, closedAt }) =>
      ({ id, supplier, status, lines: lines.map((line) => ({ ...line })), revision, createdAt, sentAt, closedAt })));
  },
  async create(venueId, accountId, supplier, lines) {
    const { writers } = await pubRows(venueId);
    if (!writers.includes(accountId)) return null;
    if ((await seenOrders(venueId)).filter((row) => isOpenOrder(row.status)).length >= SUPPLIER_ORDERS_OPEN_MAX) return null;
    const id = randomUUID();
    held.push({
      id, venueId, writtenBy: accountId, supplier, status: "draft", revision: 1,
      lines: lines.map((line) => ({ ...line, received: null })), createdAt: new Date().toISOString(), sentAt: null, closedAt: null,
    });
    return id;
  },
  async move(venueId, accountId, id, to, revision, received) {
    const { writers } = await pubRows(venueId);
    const order = writers.includes(accountId) ? (await seenOrders(venueId)).find((row) => row.id === id) : undefined;
    if (!order) return "missing";
    if (order.revision !== revision || !canMoveOrder(order.status, to)) return "conflict";
    const now = new Date().toISOString();
    if (to === "received") {
      if (!received || !receivesEveryLine(order, received)) return "invalid";
      order.lines = order.lines.map((line) => ({ ...line, received: received[line.lineKey] ?? 0 }));
      await pubStockStore().move(venueId, accountId, order.lines.filter((line) => line.received)
        .map((line) => ({ lineKey: line.lineKey, kind: "delivery", tenths: (line.received ?? 0) * 10, orderId: order.id })));
    }
    Object.assign(order, { status: to, revision: order.revision + 1, sentAt: to === "sent" ? now : order.sentAt, closedAt: to === "sent" ? null : now });
    return "saved";
  },
};

// ── Supabase ─────────────────────────────────────────────────────────────────
type Row = {
  id: string; supplier: string | null; status: string; revision: number; created_at: string; sent_at: string | null; closed_at: string | null;
  lines: { line_key: string; name: string; pack: string; ordered: number; received?: number | null }[];
};
const COLUMNS = "id,supplier,status,lines,revision,created_at,sent_at,closed_at";

function order(row: Row): SupplierOrder {
  return {
    id: row.id, supplier: row.supplier, status: row.status as OrderStatus, revision: row.revision,
    lines: row.lines.map((line) => ({ lineKey: line.line_key, name: line.name, pack: line.pack, ordered: line.ordered, received: line.received ?? null })),
    createdAt: row.created_at, sentAt: row.sent_at, closedAt: row.closed_at,
  };
}
function rows<T>({ data, error }: { data: T[] | null; error: { message: string } | null }): T[] {
  if (error) throw new Error(error.message);
  return data ?? [];
}

const durableStore: PubOrdersStore = {
  async list(venueId) {
    const pub = await pubRows(venueId);
    const from = () => visible(admin().from("pub_supplier_orders").select(COLUMNS), pub);
    const [open, closed] = await Promise.all([
      // The database holds a pub to SUPPLIER_ORDERS_OPEN_MAX open orders, so this read leaves none out.
      from().in("status", ["draft", "sent"]).order("created_at", { ascending: false }).limit(SUPPLIER_ORDERS_OPEN_MAX),
      from().in("status", ["received", "cancelled"]).order("closed_at", { ascending: false }).limit(SUPPLIER_ORDERS_CLOSED_SHOWN),
    ]);
    return shown([...rows(open), ...rows(closed)].map((row) => order(row as Row)));
  },
  async create(venueId, accountId, supplier, lines) {
    const { ids, writers } = await pubRows(venueId);
    const { data, error } = await admin().rpc("add_pub_supplier_order", {
      p_venue_id: venueId, p_venue_ids: ids, p_writers: writers, p_written_by: accountId, p_supplier: supplier, p_max_open: SUPPLIER_ORDERS_OPEN_MAX,
      p_lines: lines.map((line) => ({ line_key: line.lineKey, name: line.name, pack: line.pack, ordered: line.ordered, received: null })),
    });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return typeof data === "string" ? data : null;
  },
  async move(venueId, accountId, id, to, revision, received) {
    const { ids, writers } = await pubRows(venueId);
    const { data, error } = await admin().rpc("move_pub_supplier_order", {
      p_venue_id: venueId, p_venue_ids: ids, p_writers: writers, p_written_by: accountId,
      p_order_id: id, p_to: to, p_revision: revision, p_received: received ?? null,
    });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data === "saved" || data === "missing" || data === "invalid" ? data : "conflict";
  },
};

export const pubOrdersStore = createDualBackendStore(memoryStore, durableStore);

export function __resetPubOrders(): void {
  held = [];
}
