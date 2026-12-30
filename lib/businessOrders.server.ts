import "server-only";

import { packFromWords, sheetPackCount } from "@/lib/packMaths";
import {
  cleanOrderRequest, cleanOrderSupplier, cleanReceived,
  type BusinessOrders, type OrderStatus,
} from "@/lib/pubOrders";
import { pubCostsStore } from "@/lib/pubCostsStore";
import type { SupplierPrice } from "@/lib/pubOrders";
import { ordersNotReady, pubOrdersStore, type OrderChange } from "@/lib/pubOrdersStore";
import { cleanAttemptKey, stockLineKey } from "@/lib/pubStock";
import { pubStockStore } from "@/lib/pubStockStore";

/** Only compare the most recent invoice for the exact product and pack at each supplier. */
export async function readSupplierPrices(venueId: string): Promise<SupplierPrice[]> {
  const { lines } = await pubCostsStore().read(venueId);
  const latest = new Map<string, SupplierPrice>();
  for (const { supplier, product, pack, quantity, costPence, invoiceDate } of lines) {
    if (!packFromWords(pack) || sheetPackCount(pack) === "ambiguous") continue;
    const key = stockLineKey(product, pack);
    const pair = JSON.stringify([supplier.trim().toLowerCase(), key]);
    if (!latest.has(pair)) latest.set(pair, { key, supplier, quantity, costPence, invoiceDate });
  }
  return [...latest.values()];
}

/** The pub's orders. THROWS when they cannot be read, except before migration 0346, which reads as not ready. */
export async function readBusinessOrders(venueId: string): Promise<BusinessOrders> {
  try {
    return { ready: true, orders: await pubOrdersStore().list(venueId) };
  } catch (error) {
    if (ordersNotReady(error)) return { ready: false, orders: [] };
    throw error;
  }
}

/**
 * Saves a draft order for one supplier from lines of the pub's stock list:
 * the items of an order draft, or lines the pub chose. Each line is copied
 * with its name and pack as they are now, so a later change to the list does
 * not change a saved order. `rawKey` names the attempt: the same key sent
 * again answers the order the first try saved, also when the stock list has
 * changed since. "twice" when two of the lines are one product.
 */
export async function saveOrder(
  venueId: string, accountId: string, rawSupplier: unknown, rawLines: unknown, rawKey: unknown, insteadOf?: unknown,
): Promise<{ id: string } | "invalid" | "changed" | "twice" | "full"> {
  const supplier = cleanOrderSupplier(rawSupplier);
  const asked = cleanOrderRequest(rawLines);
  const key = cleanAttemptKey(rawKey);
  if (supplier === undefined || !asked || !key) return "invalid";
  // The attempt comes first: a saved order does not depend on the stock list as it is now.
  const before = await pubOrdersStore().saved(venueId, key);
  if (before) return { id: before };
  const original = insteadOf === undefined ? supplier : cleanOrderSupplier(insteadOf);
  if (insteadOf !== undefined && (!original || !supplier || asked.some((line) => !line.lineKey))) return "invalid";
  // Calculated lines have carried product keys since the original stock screen.
  // A manual request supplies only stock ids and quantities.
  const calculated = asked.some((line) => line.lineKey !== undefined);
  if (calculated && asked.some((line) => !line.lineKey)) return "invalid";
  const stock = await pubStockStore().read(venueId);
  const current = new Map(stock.map((line) => [line.id, line]));
  for (const { id, lineKey } of asked) {
    const line = current.get(id);
    if (line?.tied && supplier !== null) return "changed";
    if (lineKey === undefined) continue;
    if (!line || stockLineKey(line.name, line.pack) !== lineKey || (line.tied ? null : line.supplier.trim().toLowerCase()) !== (original?.toLowerCase() ?? null)) return "changed";
  }
  const lines = asked.map(({ id, packs }) => {
    const line = current.get(id);
    return line ? { lineKey: stockLineKey(line.name, line.pack), name: line.name, pack: line.pack, ordered: packs } : null;
  });
  if (lines.includes(null)) return "invalid";
  // Two of the pub's stock lines can hold one product, each kept by another member of staff. An order names a product once.
  if (new Set(lines.map((line) => line?.lineKey)).size < lines.length) return "twice";
  const draft = calculated ? { ids: asked.map(({ id }) => id), original: original ?? null } : undefined;
  const id = await pubOrdersStore().create(venueId, accountId, supplier, lines.filter((line) => line !== null), key, draft);
  if (id === "changed") return "changed";
  return id ? { id } : "full";
}

/** Marks an order sent or cancelled, or receives it with the packs that arrived for each line. */
export async function changeOrder(
  venueId: string, accountId: string, id: string, revision: number, change: { status?: unknown; received?: unknown },
): Promise<OrderChange> {
  if (change.received !== undefined) {
    if (change.status !== undefined) return "invalid";
    const received = cleanReceived(change.received);
    return received ? pubOrdersStore().move(venueId, accountId, id, "received", revision, received) : "invalid";
  }
  const to: OrderStatus | null = change.status === "sent" || change.status === "cancelled" ? change.status : null;
  return to ? pubOrdersStore().move(venueId, accountId, id, to, revision) : "invalid";
}
