// What the Stock screen knows and decides, with no React and no network in it:
// which saves are out, what to say when one fails, where an order sits on the
// screen, and the words for a line's record.

import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { isOpenOrder, ORDER_LINES_MAX, orderTransition, type BusinessOrders, type OrderLine, type SupplierOrder } from "@/lib/pubOrders";
import { formatTenths, orderDrafts, orderMessage, stockLineKey, type OrderDraft, type StockLine, type StockMoveRecord } from "@/lib/pubStock";

/** What the server said, or null when no answer came in time. */
export type Answer = { status: number; body: unknown } | null;
export type SaveRequest = { path: "/api/business/stock" | "/api/business/orders"; method: "POST" | "PATCH"; body: Record<string, unknown> };
type Trouble = {
  message: string;
  /** True when no answer came, so the save may have landed. The same request again is safe: it carries the same key. */
  again: boolean;
};
/** One thing on the screen with a save: a stock line, an order or a draft. */
export type Saving = {
  out: boolean;
  /** True while the same request is out again after it failed. */
  again: boolean;
  trouble: Trouble | null;
};

/** Takes the answer to a save. */
type OnSaved = (body: unknown) => void;

const NOT_SAVED = "That did not save.";
const NO_ANSWER = "We did not hear back. Try again and it counts once.";
const CHANGED = "That changed on another phone. Here it is now.";
const IDLE: Saving = { out: false, again: false, trouble: null };

/** A new key for one attempt to save. The request keeps it, so a resend is the same attempt. */
export const attemptKey = (): string => crypto.randomUUID();

/**
 * READS WAIT FOR SAVES. A read that began before a save can end after it and
 * put the old figure back, so nothing is read while a save is out, and a read
 * that a save overtook is dropped.
 */
export function saveGate() {
  const out = new Set<string>();
  let turn = 0;
  return {
    hold(token: string) { out.add(token); turn += 1; },
    free(token: string) { out.delete(token); },
    idle: () => out.size === 0,
    /** Goes up with each save that starts. A read keeps its answer only when this has not moved. */
    turn: () => turn,
  };
}
export type SaveGate = ReturnType<typeof saveGate>;

/** The reads of one screen. Only the newest read is kept, and none that a save overtook. */
export function stockReads<Read>({ get, gate, onRead }: { get: () => Promise<Read>; gate: SaveGate; onRead: (answer: Read) => void }) {
  let newest = 0;
  let shown = false;
  return {
    start() { shown = true; },
    stop() { shown = false; },
    async read(): Promise<void> {
      if (!shown || !gate.idle()) return;
      const turn = gate.turn();
      const mine = newest += 1;
      const answer = await get();
      if (shown && mine === newest && turn === gate.turn()) onRead(answer);
    },
  };
}

/**
 * The saves of one screen, one at a time for each item and never in the way
 * of another item. A save that fails stays with its item until the person
 * sends it again or leaves it, also after they closed the form it came from.
 *
 * A 409 IS NEVER SENT AGAIN. A request with no answer, or a 5xx or 429, can
 * be sent again as it is: the same body, so the same key.
 */
export function stockSaves({ send, gate, onChange, read }: {
  send: (request: SaveRequest) => Promise<Answer>;
  gate: SaveGate;
  /** Something about a save changed: draw again. */
  onChange: () => void;
  /** Read the pub's stock and orders again: something was saved, or may have been. */
  read: () => void;
}) {
  const held = new Map<string, Saving & { request: SaveRequest; onSaved: OnSaved }>();

  async function run(item: string, again: boolean): Promise<boolean> {
    const mine = held.get(item)!;
    held.set(item, { ...mine, out: true, again, trouble: null });
    gate.hold(item);
    onChange();
    const answer = await send(mine.request);
    gate.free(item);
    if (answer && answer.status >= 200 && answer.status < 300) {
      held.delete(item);
      mine.onSaved(answer.body);
      onChange();
      read();
      return true;
    }
    const lost = !answer || answer.status >= 500 || answer.status === 429;
    const message = answer?.status === 409 ? CHANGED : lost ? NO_ANSWER : errorMessageFrom(answer?.body, NOT_SAVED);
    held.set(item, { ...mine, out: false, again: false, trouble: { message, again: lost } });
    onChange();
    // A 400 or a 409 says the screen shows a thing the server does not hold as shown: a line that is another product now, an order that moved on.
    if (lost || answer?.status === 409 || answer?.status === 400) read();
    return false;
  }

  return {
    of: (item: string): Saving => held.get(item) ?? IDLE,
    /** Answers true once saved. Nothing starts while the item has a save out or one that may have landed. */
    start(item: string, request: SaveRequest, onSaved: OnSaved = () => {}): Promise<boolean> {
      const now = held.get(item);
      if (now?.out || now?.trouble?.again) return Promise.resolve(false);
      held.set(item, { out: false, again: false, trouble: null, request, onSaved });
      return run(item, false);
    },
    again(item: string): Promise<boolean> {
      const now = held.get(item);
      return now && !now.out && now.trouble?.again ? run(item, true) : Promise.resolve(false);
    },
    leave(item: string) {
      if (held.get(item)?.out) return;
      held.delete(item);
      onChange();
    },
    /** Lets go of what failed for items of one kind that left the screen, so it never shows on a later item of the same name. */
    only(prefix: string, shown: ReadonlySet<string>) {
      const gone = [...held].filter(([item, saving]) => item.startsWith(prefix) && !saving.out && !shown.has(item));
      for (const [item] of gone) held.delete(item);
      if (gone.length > 0) onChange();
    },
  };
}

/** True while the item must not start another save. */
export const isHeld = (saving: Saving): boolean => saving.out || Boolean(saving.trouble?.again);

// ── Orders on the screen ─────────────────────────────────────────────────────

export type OrderEntry =
  /** Lines under par that no open order covers. Not saved. */
  | { kind: "draft"; id: string; supplier: string | null; items: OrderDraft["items"]; message: string }
  | { kind: "order"; id: string; supplier: string | null; order: SupplierOrder; message: string };

const supplierKey = (supplier: string | null): string => (supplier === null ? "" : supplier.trim().toLowerCase());

export function uncoveredStock(
  lines: readonly StockLine[], orders: readonly SupplierOrder[], waiting: ReadonlySet<string> = new Set(),
): StockLine[] {
  const coming = new Map<string, number>();
  for (const order of orders) {
    if (!isOpenOrder(order.status)) continue;
    for (const line of order.lines) coming.set(line.lineKey, (coming.get(line.lineKey) ?? 0) + line.ordered);
  }
  return lines.filter((line) => !waiting.has(stockLineKey(line.name, line.pack))).map((line) => {
    const held = line.onHandTenths ?? line.countTenths ?? null;
    const packs = coming.get(stockLineKey(line.name, line.pack)) ?? 0;
    return held === null || packs === 0 ? line : { ...line, onHandTenths: held + packs * 10 };
  });
}

/**
 * What "To order" shows, in supplier order with the landlord last. A supplier
 * keeps its place whatever happens to its order: saved, sent, arrived.
 *
 * PACKS ON AN OPEN ORDER ARE NOT ASKED FOR AGAIN. A draft holds only what the
 * pub's open orders do not cover. `stay` names orders this screen closed: they
 * keep their place until the page is opened again. Other closed orders are `earlier`.
 * `waiting` names products whose packs arrived and are not in `lines` yet
 * (`arrivalsWaiting`): no draft asks for those.
 */
export function orderEntries(
  lines: readonly StockLine[], orders: readonly SupplierOrder[], pubName: string, stay: ReadonlySet<string>, waiting: ReadonlySet<string> = new Set(),
): { entries: OrderEntry[]; earlier: SupplierOrder[] } {
  const uncovered = uncoveredStock(lines, orders, waiting);
  const entries: OrderEntry[] = [
    ...orders.filter((order) => isOpenOrder(order.status) || stay.has(order.id)).map((order) => ({
      kind: "order" as const, id: order.id, supplier: order.supplier, order,
      message: orderMessage(pubName, order.lines.map((line) => ({ packs: line.ordered, name: line.name, pack: line.pack }))),
    })),
    ...orderDrafts(uncovered, pubName).flatMap((draft) => {
      const id = `draft:${supplierKey(draft.supplier)}`;
      if (draft.items.length <= ORDER_LINES_MAX) return [{ kind: "draft" as const, id, ...draft }];
      return Array.from({ length: Math.ceil(draft.items.length / ORDER_LINES_MAX) }, (_, index) => {
        const items = draft.items.slice(index * ORDER_LINES_MAX, (index + 1) * ORDER_LINES_MAX);
        return { kind: "draft" as const, id: `batch:${index}:${id}`, supplier: draft.supplier, items, message: orderMessage(pubName, items) };
      });
    }),
  ];
  // Within a supplier: its orders, oldest first, then what is still to order.
  const within = (entry: OrderEntry) => (entry.kind === "order" ? `0${entry.order.createdAt}` : "1");
  entries.sort((a, b) => {
    if ((a.supplier === null) !== (b.supplier === null)) return a.supplier === null ? 1 : -1;
    return supplierKey(a.supplier).localeCompare(supplierKey(b.supplier)) || within(a).localeCompare(within(b));
  });
  return { entries, earlier: orders.filter((order) => !isOpenOrder(order.status) && !stay.has(order.id)) };
}

/** A receive this screen saved: the products that got packs, and the `moment` its answer arrived. */
export type Arrival = { keys: readonly string[]; at: number };

/**
 * THE STOCK READ AFTER A RECEIVE BRINGS THE PACKS. The screen adds nothing to a line itself. So until a read of the
 * stock that was asked for after the receive's answer has landed, the lines on screen do not hold what arrived, and
 * a draft would ask for the same packs a second time. These are the products that still wait. `stockBegan` is the
 * `moment` the stock on screen was asked for.
 */
export function arrivalsWaiting(arrivals: readonly Arrival[], stockBegan: number): ReadonlySet<string> {
  return new Set(arrivals.filter((arrival) => arrival.at > stockBegan).flatMap((arrival) => arrival.keys));
}

/** The order a saved draft becomes, as the server holds it, so it shows before the next read. */
export function savedOrder(id: string, supplier: string | null, items: OrderDraft["items"], now: string): SupplierOrder {
  return {
    id, supplier, status: "draft", revision: 1, createdAt: now, sentAt: null, closedAt: null,
    lines: items.map((item) => ({ lineKey: stockLineKey(item.name, item.pack), name: item.name, pack: item.pack, ordered: item.packs, received: null })),
  };
}

/** The order after a change this screen saved. `received` is by line key. */
export function movedOrder(order: SupplierOrder, to: "sent" | "cancelled" | "received", now: string, received?: Readonly<Record<string, number>>): SupplierOrder {
  const packs = received && Object.fromEntries(order.lines.map(({ lineKey }) => [lineKey, received[lineKey] ?? 0]));
  const result = orderTransition(order, to, order.revision, packs, now);
  return result.kind === "change" ? result.next : order;
}

/**
 * RULE B FOR ORDERS. An order on screen is replaced only by one that is not older: a revision that is not lower.
 * So an answer or a read that comes late never puts an earlier state of an order back.
 */
const newerOrder = (held: SupplierOrder | undefined, next: SupplierOrder): SupplierOrder => (held && held.revision > next.revision ? held : next);

/** The orders with one of them as this screen last saved it. A new one goes first, with the open orders. */
export function withOrder(held: BusinessOrders, order: SupplierOrder): BusinessOrders {
  const known = held.orders.some((row) => row.id === order.id);
  return { ...held, orders: known ? held.orders.map((row) => (row.id === order.id ? newerOrder(row, order) : row)) : [order, ...held.orders] };
}

/** The orders after a read. The read says which orders the pub has and in what order. Each one keeps the newer of its two states. */
export function withOrdersRead(held: BusinessOrders | null, read: BusinessOrders): BusinessOrders {
  if (!held) return read;
  const known = new Map(held.orders.map((order) => [order.id, order]));
  return { ...read, orders: read.orders.map((order) => newerOrder(known.get(order.id), order)) };
}

/** True when the pub's stock list still holds the product of an order line. */
export const onStockList = (line: Pick<OrderLine, "lineKey">, lines: readonly StockLine[]): boolean =>
  lines.some((row) => stockLineKey(row.name, row.pack) === line.lineKey);

// ── Words ────────────────────────────────────────────────────────────────────

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Europe/London" });
/** "21 Dec". */
export const dayWords = (at: string): string => DAY.format(new Date(at));

/** "Saved, not sent", "Sent 21 Dec", "Arrived 23 Dec" or "Cancelled 22 Dec". */
export function orderStateWords(order: Pick<SupplierOrder, "status" | "sentAt" | "closedAt">): string {
  if (order.status === "draft") return "Saved, not sent";
  if (order.status === "sent") return order.sentAt ? `Sent ${dayWords(order.sentAt)}` : "Sent";
  const word = order.status === "received" ? "Arrived" : "Cancelled";
  return order.closedAt ? `${word} ${dayWords(order.closedAt)}` : word;
}

/** "2 packs", "1 pack" or, under one pack, "0.3". A sale is often a small part of a pack. */
function amountWords(tenths: number): string {
  const size = Math.abs(tenths);
  const whole = Math.round(size);
  if (whole >= 10) return `${formatTenths(whole)} ${whole === 10 ? "pack" : "packs"}`;
  const packs = Math.round(size * 10) / 100;
  return packs < 0.01 ? "under 0.01" : String(packs);
}

/** One entry of a line's record in plain words: "Counted 2.5", "Delivery, 2 packs, order of 21 Dec", "Waste, 0.3, Line clean". A sale above zero is a returned sale. */
export function moveWords(move: Pick<StockMoveRecord, "kind" | "tenths" | "orderId" | "note">, orders: readonly Pick<SupplierOrder, "id" | "createdAt">[]): string {
  if (move.kind === "count") return `Counted ${formatTenths(Math.round(move.tenths))}`;
  const order = move.orderId ? orders.find((row) => row.id === move.orderId) : undefined;
  const what = { delivery: "Delivery", waste: "Waste", sale: move.tenths > 0 ? "Sale returned" : "Sold", correction: move.tenths < 0 ? "Taken off" : "Added" }[move.kind];
  return [what, amountWords(move.tenths), move.orderId ? (order ? `order of ${dayWords(order.createdAt)}` : "from an order") : null, move.note]
    .filter(Boolean).join(", ");
}
