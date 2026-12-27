import "server-only";

import {
  cleanOrderRequest, cleanOrderSupplier, cleanReceived,
  type BusinessOrders, type OrderStatus,
} from "@/lib/pubOrders";
import { ordersNotReady, pubOrdersStore, type OrderChange } from "@/lib/pubOrdersStore";
import { stockLineKey } from "@/lib/pubStock";
import { pubStockStore } from "@/lib/pubStockStore";

/** The pub's orders. THROWS when they cannot be read, except before migration 0341, which reads as not ready. */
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
 * not change a saved order.
 */
export async function saveOrder(venueId: string, accountId: string, rawSupplier: unknown, rawLines: unknown): Promise<{ id: string } | "invalid" | "full"> {
  const supplier = cleanOrderSupplier(rawSupplier);
  const asked = cleanOrderRequest(rawLines);
  if (supplier === undefined || !asked) return "invalid";
  const stock = await pubStockStore().read(venueId);
  const lines = asked.map(({ id, packs }) => {
    const line = stock.find((row) => row.id === id);
    return line ? { lineKey: stockLineKey(line.name, line.pack), name: line.name, pack: line.pack, ordered: packs } : null;
  });
  if (lines.includes(null)) return "invalid";
  const id = await pubOrdersStore().create(venueId, accountId, supplier, lines.filter((line) => line !== null));
  return id ? { id } : "full";
}

/** Marks an order sent or cancelled, or receives it with the packs that arrived for each line. */
export async function changeOrder(
  venueId: string, accountId: string, id: string, revision: number, change: { status?: unknown; received?: unknown },
): Promise<OrderChange> {
  if (change.received !== undefined) {
    const received = cleanReceived(change.received);
    return received ? pubOrdersStore().move(venueId, accountId, id, "received", revision, received) : "invalid";
  }
  const to: OrderStatus | null = change.status === "sent" || change.status === "cancelled" ? change.status : null;
  return to ? pubOrdersStore().move(venueId, accountId, id, to, revision) : "invalid";
}
