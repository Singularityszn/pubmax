// What the Stock screen knows and decides, with no React and no network in it:
// which saves are out, what to say when one fails, where an order sits on the
// screen, and the words for a line's record.

import { errorMessageFrom } from "@/lib/apiErrorMessage";
import { isOpenOrder, type BusinessOrders, type OrderLine, type SupplierOrder } from "@/lib/pubOrders";
import {
  formatTenths, orderDrafts, stockLineKey,
  type BusinessStock, type OrderDraft, type StockLine, type StockMoveRecord,
} from "@/lib/pubStock";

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
    if (lost || answer?.status === 409) read();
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

/**
 * What "To order" shows, in supplier order with the landlord last. A supplier
 * keeps its place whatever happens to its order: saved, sent, arrived.
 *
 * PACKS ON AN OPEN ORDER ARE NOT ASKED FOR AGAIN. A draft holds only what the
 * pub's open orders do not cover. `stay` names orders this screen closed: they
 * keep their place until the page is opened again. Other closed orders are `earlier`.
 */
export function orderEntries(
  lines: readonly StockLine[], orders: readonly SupplierOrder[], pubName: string, stay: ReadonlySet<string>,
): { entries: OrderEntry[]; earlier: SupplierOrder[] } {
  const coming = new Map<string, number>();
  for (const order of orders) {
    if (!isOpenOrder(order.status)) continue;
    for (const line of order.lines) coming.set(line.lineKey, (coming.get(line.lineKey) ?? 0) + line.ordered);
  }
  const uncovered = lines.map((line) => {
    const held = line.onHandTenths ?? line.countTenths ?? null;
    const packs = coming.get(stockLineKey(line.name, line.pack)) ?? 0;
    return held === null || packs === 0 ? line : { ...line, onHandTenths: held + packs * 10 };
  });
  const entries: OrderEntry[] = [
    ...orders.filter((order) => isOpenOrder(order.status) || stay.has(order.id)).map((order) => ({
      kind: "order" as const, id: order.id, supplier: order.supplier, order,
      message: orderMessage(pubName, order.lines.map((line) => ({ packs: line.ordered, name: line.name, pack: line.pack }))),
    })),
    ...orderDrafts(uncovered, pubName).map((draft) => ({
      kind: "draft" as const, id: `draft:${supplierKey(draft.supplier)}`, supplier: draft.supplier, items: draft.items, message: draft.message,
    })),
  ];
  // Within a supplier: its orders, oldest first, then what is still to order.
  const within = (entry: OrderEntry) => (entry.kind === "order" ? `0${entry.order.createdAt}` : "1");
  entries.sort((a, b) => {
    if ((a.supplier === null) !== (b.supplier === null)) return a.supplier === null ? 1 : -1;
    return supplierKey(a.supplier).localeCompare(supplierKey(b.supplier)) || within(a).localeCompare(within(b));
  });
  return { entries, earlier: orders.filter((order) => !isOpenOrder(order.status) && !stay.has(order.id)) };
}

function orderMessage(pubName: string, items: readonly { packs: number; name: string; pack: string }[]): string {
  return [`Order from ${pubName}`, "", ...items.map((item) => `${item.packs} x ${item.name}, ${item.pack}`)].join("\n");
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
  return {
    ...order, status: to, revision: order.revision + 1,
    sentAt: to === "sent" ? now : order.sentAt, closedAt: to === "sent" ? null : now,
    lines: received ? order.lines.map((line) => ({ ...line, received: received[line.lineKey] ?? 0 })) : order.lines,
  };
}

/** The orders with one of them as this screen last saved it. A new one goes first, with the open orders. */
export function withOrder(held: BusinessOrders, order: SupplierOrder): BusinessOrders {
  const known = held.orders.some((row) => row.id === order.id);
  return { ...held, orders: known ? held.orders.map((row) => (row.id === order.id ? order : row)) : [order, ...held.orders] };
}

/** True when the pub's stock list still holds the product of an order line. */
export const onStockList = (line: Pick<OrderLine, "lineKey">, lines: readonly StockLine[]): boolean =>
  lines.some((row) => stockLineKey(row.name, row.pack) === line.lineKey);

/**
 * What a line holds after a delivery or waste this screen saved. A line with no count stays not counted.
 *
 * `sinceMove` is the line's newest move when the save was sent. A line that has moved since then was read again,
 * and that read holds the change or comes before a newer one, so the change is NEVER ADDED A SECOND TIME.
 */
export function withMove(stock: BusinessStock, lineId: string, tenths: number, sinceMove: number): BusinessStock {
  return {
    ...stock, lines: stock.lines.map((line) => (line.id === lineId && line.onHandTenths !== null && line.lastMove === sinceMove
      ? { ...line, onHandTenths: Math.max(0, line.onHandTenths + tenths) } : line)),
  };
}

/** Each line's newest move now, to give back to `withMove` or `withArrival` when a save sent now is answered. */
export const newestMoves = (lines: readonly StockLine[]): ReadonlyMap<string, number> => new Map(lines.map((line) => [line.id, line.lastMove]));

/**
 * The stock after an order arrived. Where two of the pub's lines hold one
 * product the server chooses the line, so this leaves both for the next read.
 */
export function withArrival(stock: BusinessStock, received: Readonly<Record<string, number>>, sinceMoves: ReadonlyMap<string, number>): BusinessStock {
  let next = stock;
  for (const [lineKey, packs] of Object.entries(received)) {
    const lines = stock.lines.filter((line) => stockLineKey(line.name, line.pack) === lineKey);
    if (lines.length === 1 && packs > 0) next = withMove(next, lines[0]!.id, packs * 10, sinceMoves.get(lines[0]!.id) ?? -1);
  }
  return next;
}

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

/** One entry of a line's record in plain words: "Counted 2.5", "Delivery, 2 packs, order of 21 Dec", "Waste, 0.3, Line clean". */
export function moveWords(move: Pick<StockMoveRecord, "kind" | "tenths" | "orderId" | "note">, orders: readonly Pick<SupplierOrder, "id" | "createdAt">[]): string {
  if (move.kind === "count") return `Counted ${formatTenths(Math.round(move.tenths))}`;
  const order = move.orderId ? orders.find((row) => row.id === move.orderId) : undefined;
  const what = { delivery: "Delivery", waste: "Waste", sale: "Sold", correction: move.tenths < 0 ? "Taken off" : "Added" }[move.kind];
  return [what, amountWords(move.tenths), move.orderId ? (order ? `order of ${dayWords(order.createdAt)}` : "from an order") : null, move.note]
    .filter(Boolean).join(", ");
}
