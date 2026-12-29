// A pub's orders to its suppliers - dual backend (process memory + Supabase,
// migration 0346). Browser roles hold no grant, so every read and write comes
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
// A SAVE OR A CHANGE SENT TWICE HAPPENS ONCE. `create` takes a key that names
// the attempt, and the same key answers the same order. `move` answers "saved"
// again when the order is already where the caller asked, one revision on.
//
// Every method THROWS on a hard failure. `ordersNotReady` says when the throw
// means the table or a function is not there yet.

import "server-only";

import { randomUUID } from "crypto";

import {
  isOpenOrder, orderTransition, SUPPLIER_ORDERS_CLOSED_SHOWN, SUPPLIER_ORDERS_OPEN_MAX,
  type OrderLine, type OrderStatus, type SupplierOrder,
} from "@/lib/pubOrders";
import { pubRows, visible } from "@/lib/pubRows.server";
import { packsToOrder, STOCK_LINES_MAX, stockLineKey } from "@/lib/pubStock";
import { pubStockStore } from "@/lib/pubStockStore";
import { admin, createDualBackendStore, isMissingDatabaseFunction, missingTables } from "@/lib/storeBackend";

export type OrderChange = "saved" | "missing" | "conflict" | "invalid";
type DraftCheck = { ids: string[]; original: string | null };
type NewLine = Omit<OrderLine, "received">;

export type PubOrdersStore = {
  /** Open orders, newest first, then the newest closed ones. */
  list(venueId: string): Promise<SupplierOrder[]>;
  byId(venueId: string, id: string): Promise<SupplierOrder | null>;
  /** The order this pub saved with that attempt key, or null. */
  saved(venueId: string, key: string): Promise<string | null>;
  /**
   * Saves a draft order and answers its id. `key` names the attempt: the same key answers the order it saved before.
   * Null when the pub is full. A calculated draft returns "changed" if its shortage is no longer current.
   */
  create(venueId: string, accountId: string, supplier: string | null, lines: readonly NewLine[], key: string, draft?: DraftCheck): Promise<string | null>;
  /**
   * Moves an order to `to` when it is at `revision` and may move that way.
   * To receive, `received` holds the packs that arrived for every line.
   */
  move(venueId: string, accountId: string, id: string, to: OrderStatus, revision: number, received?: Record<string, number>): Promise<OrderChange>;
};

const missingTable = missingTables("pub_supplier_orders");
/** True when a store error means migration 0346 is not applied yet. */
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
type Held = SupplierOrder & { venueId: string; writtenBy: string; key: string };
let held: Held[] = [];

function seenOrders({ ids, writers }: Awaited<ReturnType<typeof pubRows>>): Held[] {
  return held.filter((row) => ids.includes(row.venueId) && writers.includes(row.writtenBy));
}

// The stock write can yield. Keep a second change to this order behind it until it commits or fails.
const pending = new Map<string, Promise<OrderChange>>();

function copyOrder({ id, supplier, status, lines, revision, createdAt, sentAt, closedAt }: SupplierOrder): SupplierOrder {
  return { id, supplier, status, lines: lines.map((line) => ({ ...line })), revision, createdAt, sentAt, closedAt };
}

const memoryStore: PubOrdersStore = {
  async list(venueId) {
    return shown(seenOrders(await pubRows(venueId)).map(copyOrder));
  },
  async byId(venueId, id) {
    const row = seenOrders(await pubRows(venueId)).find((item) => item.id === id);
    return row ? copyOrder(row) : null;
  },
  async saved(venueId, key) {
    return seenOrders(await pubRows(venueId)).find((row) => row.key === key)?.id ?? null;
  },
  async create(venueId, accountId, supplier, lines, key, draft) {
    const pub = await pubRows(venueId);
    if (!pub.writers.includes(accountId)) return null;
    const stock = draft ? await pubStockStore().read(venueId) : [];
    const seen = seenOrders(pub);
    const sameAttempt = seen.find((row) => row.key === key);
    if (sameAttempt) return sameAttempt.id;
    if (draft) {
      if (stock.length > STOCK_LINES_MAX || new Set(stock.map((line) => stockLineKey(line.name, line.pack))).size !== stock.length) return "changed";
      const incoming = seen.filter((order) => isOpenOrder(order.status)).flatMap((order) => order.lines);
      for (const [index, item] of lines.entries()) {
        const line = stock.find(({ id }) => id === draft.ids[index]);
        if (!line || stockLineKey(line.name, line.pack) !== item.lineKey ||
          (line.tied ? null : line.supplier.trim().toLowerCase()) !== (draft.original?.toLowerCase() ?? null)) return "changed";
        const due = incoming.reduce((sum, part) => part.lineKey === item.lineKey ? sum + part.ordered : sum, 0);
        if (item.ordered !== (packsToOrder(line) ?? 0) - due) return "changed";
      }
    }
    if (seen.filter((row) => isOpenOrder(row.status)).length >= SUPPLIER_ORDERS_OPEN_MAX) return null;
    const id = randomUUID();
    held.push({
      id, venueId, writtenBy: accountId, key, supplier, status: "draft", revision: 1,
      lines: lines.map((line) => ({ ...line, received: null })), createdAt: new Date().toISOString(), sentAt: null, closedAt: null,
    });
    return id;
  },
  async move(venueId, accountId, id, to, revision, received) {
    const previous = pending.get(id);
    const change = async (): Promise<OrderChange> => {
      const pub = await pubRows(venueId);
      const order = pub.writers.includes(accountId) ? seenOrders(pub).find((row) => row.id === id) : undefined;
      if (!order) return "missing";
      const result = orderTransition(order, to, revision, received, new Date().toISOString());
      if (result.kind !== "change") return result.kind;
      if (to === "received") {
        await pubStockStore().move(venueId, accountId, result.next.lines.filter((line) => line.received)
          .map((line) => ({ lineKey: line.lineKey, kind: "delivery", tenths: line.received! * 10, orderId: order.id, key: `order:${order.id}` })));
      }
      Object.assign(order, result.next);
      return "saved";
    };
    const current = previous ? previous.then(change, change) : change();
    pending.set(id, current);
    try {
      return await current;
    } finally {
      if (pending.get(id) === current) pending.delete(id);
    }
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
function rows<T>({ data, error }: { data: T[] | null; error: { message: string; code?: string } | null }): T[] {
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data ?? [];
}

const durableStore: PubOrdersStore = {
  async list(venueId) {
    const { ids, writers } = await pubRows(venueId);
    const result = await admin().rpc("pub_orders_for_stock", {
      p_venue_ids: ids, p_writers: writers, p_closed: SUPPLIER_ORDERS_CLOSED_SHOWN,
    }).select(COLUMNS);
    if (result.error) throw Object.assign(new Error(result.error.message), { code: result.error.code });
    if (!Array.isArray(result.data)) throw new Error("Expected a list of supplier orders.");
    return result.data.map((row) => order(row as Row));
  },
  async byId(venueId, id) {
    const [row] = rows(await visible(admin().from("pub_supplier_orders").select(COLUMNS).eq("id", id), await pubRows(venueId)).limit(1));
    return row ? order(row as Row) : null;
  },
  async saved(venueId, key) {
    return rows<{ id: string }>(await visible(admin().from("pub_supplier_orders").select("id").eq("key", key), await pubRows(venueId)).limit(1))[0]?.id ?? null;
  },
  async create(venueId, accountId, supplier, lines, key, draft) {
    const { ids, writers } = await pubRows(venueId);
    const args = {
      p_venue_id: venueId, p_venue_ids: ids, p_written_by: accountId, p_supplier: supplier, p_key: key,
      p_max_open: SUPPLIER_ORDERS_OPEN_MAX,
      p_lines: lines.map((line) => ({ line_key: line.lineKey, name: line.name, pack: line.pack, ordered: line.ordered, received: null })),
    };
    const { data, error } = draft
      ? await admin().rpc("save_pub_order_draft", { ...args, p_ids: draft.ids, p_original: draft.original })
      : await admin().rpc("add_pub_supplier_order", { ...args, p_writers: writers });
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
