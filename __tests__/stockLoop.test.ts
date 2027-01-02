import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  arrivalsWaiting, attemptKey, isHeld, moveWords, movedOrder, onStockList, orderEntries, orderStateWords, saveGate, stockReads,
  stockSaves, withOrder, withOrdersRead, type Answer, type SaveRequest,
} from "@/components/business/stockLoop";
import type { SupplierOrder } from "@/lib/pubOrders";
import { cleanAttemptKey, stockLineKey, type BusinessStock, type StockLine } from "@/lib/pubStock";

const line = (id: string, name: string, supplier: string, held: number | null, more: Partial<StockLine> = {}): StockLine => ({
  id, name, supplier, pack: "11 gal keg", parTenths: 30, tied: false, countTenths: held, countedAt: held === null ? null : "2026-12-20T10:00:00Z",
  onHandTenths: held, lastMove: 0, ...more,
});
const order = (id: string, supplier: string | null, status: SupplierOrder["status"], items: [string, number][], createdAt = "2026-12-21T09:00:00Z"): SupplierOrder => ({
  id, supplier, status, revision: 1, createdAt, sentAt: null, closedAt: status === "received" || status === "cancelled" ? "2026-12-23T09:00:00Z" : null,
  lines: items.map(([name, ordered]) => ({ lineKey: stockLineKey(name, "11 gal keg"), name, pack: "11 gal keg", ordered, received: null })),
});

/** A server the test answers by hand, one request at a time. */
function server() {
  const sent: SaveRequest[] = [];
  const waiting: ((answer: Answer) => void)[] = [];
  const read = vi.fn();
  const gate = saveGate();
  const saves = stockSaves({
    gate, onChange: () => {}, read,
    send: (request) => new Promise<Answer>((resolve) => { sent.push(request); waiting.push(resolve); }),
  });
  return { sent, read, gate, saves, answer: (status: number | null, body: unknown = {}, at = 0) => waiting.splice(at, 1)[0]!(status === null ? null : { status, body }) };
}
const delivery = (key = attemptKey()): SaveRequest => ({ path: "/api/business/stock", method: "POST", body: { id: "a", key: "guinness|11 gal keg", move: { kind: "delivery", tenths: 10, key } } });

describe("a save from the Stock screen", () => {
  it("sends a lost request again with the same key, once the person asks, and never by itself", async () => {
    const { sent, saves, read, answer } = server();
    const saved = vi.fn();
    const first = saves.start("move:a", delivery(), saved);
    expect(saves.of("move:a")).toMatchObject({ out: true, trouble: null });
    answer(null);
    expect(await first).toBe(false);
    expect(saves.of("move:a").trouble).toEqual({ message: "No reply. Try again. It only counts once.", again: true });
    expect(isHeld(saves.of("move:a"))).toBe(true);
    // The first try may have landed, so the screen reads again, and nothing else was sent.
    expect(read).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
    // A new delivery cannot start on top of one that may have landed: it would count twice.
    expect(await saves.start("move:a", delivery())).toBe(false);
    expect(sent).toHaveLength(1);

    const second = saves.again("move:a");
    expect(saves.of("move:a")).toMatchObject({ out: true, again: true });
    answer(201);
    expect(await second).toBe(true);
    expect(sent[1]).toBe(sent[0]);
    expect(cleanAttemptKey((sent[0]!.body.move as { key: string }).key)).not.toBeNull();
    // The answer is taken once. The read after the lost answer may already show the delivery: `withMove` then adds nothing.
    expect(saved.mock.calls).toEqual([[{}]]);
    expect(saves.of("move:a")).toEqual({ out: false, again: false, trouble: null });
  });

  it("never sends a refused change again: not after 409, and not after a 400", async () => {
    const { sent, saves, read, answer } = server();
    const first = saves.start("order-1", { path: "/api/business/orders", method: "PATCH", body: { id: "order-1", revision: 1, status: "sent" } });
    answer(409, { error: "That order has changed. Load it again.", code: "ORDER_CHANGED" });
    await first;
    expect(saves.of("order-1").trouble).toEqual({ message: "That changed on another phone. Here it is now.", again: false });
    expect(read).toHaveBeenCalledTimes(1);
    expect(await saves.again("order-1")).toBe(false);

    // The person may try a new change on what the screen shows now.
    const next = saves.start("order-1", { path: "/api/business/orders", method: "PATCH", body: { id: "order-1", revision: 2, status: "sent" } });
    answer(400, { error: "Choose an order.", code: "INVALID_REQUEST" });
    await next;
    expect(saves.of("order-1").trouble).toEqual({ message: "Choose an order.", again: false });
    expect(sent).toHaveLength(2);
    // A 400 also reads again: a delivery for a line that is another product now shows that line as it is.
    expect(read).toHaveBeenCalledTimes(2);
    saves.leave("order-1");
    expect(saves.of("order-1").trouble).toBeNull();
  });

  it("keeps a request that hangs to its own line", async () => {
    const { sent, saves, answer } = server();
    void saves.start("move:a", delivery());
    const other = saves.start("move:b", delivery());
    expect(sent).toHaveLength(2);
    // The second line's answer comes while the first still hangs.
    answer(201, {}, 1);
    expect(await other).toBe(true);
    expect(isHeld(saves.of("move:b"))).toBe(false);
    expect(saves.of("move:a")).toMatchObject({ out: true });
  });

  it("lets go of what failed on a draft that left the screen", async () => {
    const { saves, answer } = server();
    const first = saves.start("draft:fennel", delivery());
    answer(null);
    await first;
    saves.only("draft:", new Set(["draft:fennel"]));
    expect(saves.of("draft:fennel").trouble).not.toBeNull();
    saves.only("draft:", new Set());
    expect(saves.of("draft:fennel").trouble).toBeNull();
  });
});

describe("a read of the Stock screen", () => {
  function reader() {
    const gate = saveGate();
    const waiting: ((value: string) => void)[] = [];
    const shown: string[] = [];
    const reads = stockReads({ gate, get: () => new Promise<string>((resolve) => { waiting.push(resolve); }), onRead: (answer) => shown.push(answer) });
    reads.start();
    return { gate, reads, waiting, shown };
  }

  it("does not start while a save is out, and drops an answer that a save overtook", async () => {
    const { gate, reads, waiting, shown } = reader();
    const before = reads.read();
    gate.hold("move:a");
    await reads.read();
    expect(waiting).toHaveLength(1);
    gate.free("move:a");
    waiting[0]!("the figure from before the save");
    await before;
    expect(shown).toEqual([]);

    const after = reads.read();
    waiting[1]!("the figure after the save");
    await after;
    expect(shown).toEqual(["the figure after the save"]);
  });

  it("keeps the newest read when an older one answers late, and nothing after the screen has gone", async () => {
    const { reads, waiting, shown } = reader();
    const older = reads.read();
    const newer = reads.read();
    waiting[1]!("newer");
    await newer;
    waiting[0]!("older");
    await older;
    expect(shown).toEqual(["newer"]);

    const last = reads.read();
    reads.stop();
    waiting[2]!("late");
    await last;
    expect(shown).toEqual(["newer"]);
  });
});

describe("what To order shows", () => {
  const lines = [line("a", "Guinness", "Fennel & Hart", 5), line("b", "Tidewater Best", "Fennel & Hart", 15), line("c", "Mild", "Arbour", 0), line("d", "House Lager", "Tied Co", 10, { tied: true })];

  it("lists each supplier in order with the landlord last, and a draft only for what no open order covers", () => {
    const none = orderEntries(lines, [], "The Anchor", new Set());
    expect(none.entries.map((entry) => [entry.kind, entry.supplier])).toEqual([["draft", "Arbour"], ["draft", "Fennel & Hart"], ["draft", null]]);

    // Guinness needs 3 and Tidewater Best 2. An open order holds 3 Guinness and 1 Tidewater Best.
    const open = order("o1", "Fennel & Hart", "sent", [["Guinness", 3], ["Tidewater Best", 1]]);
    const { entries, earlier } = orderEntries(lines, [open], "The Anchor", new Set());
    expect(entries.map((entry) => entry.id)).toEqual(["draft:arbour", "o1", "draft:fennel & hart", "draft:"]);
    const more = entries[2]!;
    expect(more.kind === "draft" && more.items).toEqual([{ id: "b", name: "Tidewater Best", pack: "11 gal keg", packs: 1 }]);
    expect(entries[1]!.message).toBe("Order from The Anchor\n\n3 x Guinness, 11 gal keg\n1 x Tidewater Best, 11 gal keg");
    expect(earlier).toEqual([]);
  });

  it("asks for nothing on a line whose packs arrived until a read of the stock that was asked for after that has landed", () => {
    // The stock on screen was asked for at moment 10. An order of Guinness arrived at 12, and one of Stout at 8.
    const arrivals = [{ keys: ["guinness|11 gal keg"], at: 12 }, { keys: ["stout|11 gal keg"], at: 8 }];
    expect([...arrivalsWaiting(arrivals, 10)]).toEqual(["guinness|11 gal keg"]);
    // A read asked for after the arrival landed: nothing waits. A read asked for at the same moment cannot be: each moment is later.
    expect([...arrivalsWaiting(arrivals, 13)]).toEqual([]);
    const every = orderEntries(lines, [], "The Anchor", new Set()).entries.flatMap((entry) => (entry.kind === "draft" ? entry.items.map((item) => item.name) : []));
    const product = lines.find((line) => every.includes(line.name))!;
    const waiting = new Set([`${product.name.toLowerCase()}|${product.pack.toLowerCase()}`]);
    const left = orderEntries(lines, [], "The Anchor", new Set(), waiting).entries.flatMap((entry) => (entry.kind === "draft" ? entry.items.map((item) => item.name) : []));
    expect(left).toEqual(every.filter((name) => name !== product.name));
    expect(every).toContain(product.name);
  });

  it("keeps an order this screen closed in its place, and lists other closed orders as earlier", () => {
    const arrived = order("o1", "Fennel & Hart", "received", [["Guinness", 3]]);
    const old = order("o2", "Arbour", "cancelled", [["Mild", 3]]);
    const { entries, earlier } = orderEntries(lines, [arrived, old], "The Anchor", new Set(["o1"]));
    // A closed order covers nothing: what is still under par is asked for again.
    expect(entries.map((entry) => entry.id)).toEqual(["draft:arbour", "o1", "draft:fennel & hart", "draft:"]);
    expect(earlier.map((row) => row.id)).toEqual(["o2"]);
  });

  it("shows a saved draft as its order before the next read, in the same place", () => {
    const draft = orderEntries(lines, [], "The Anchor", new Set()).entries[1]!;
    if (draft.kind !== "draft") throw new Error("expected a draft");
    const saved = order("o9", draft.supplier, "draft", draft.items.map(({ name, packs }) => [name, packs]), "2026-12-27T10:00:00Z");
    const held = withOrder({ ready: true, orders: [] }, saved);
    expect(orderEntries(lines, held.orders, "The Anchor", new Set()).entries.map((entry) => entry.id)).toEqual(["draft:arbour", "o9", "draft:"]);
    const sent = movedOrder(saved, "sent", "2026-12-27T10:01:00Z");
    expect(sent).toMatchObject({ status: "sent", revision: 2, sentAt: "2026-12-27T10:01:00Z", closedAt: null });
    expect(withOrder(held, sent).orders).toEqual([sent]);
  });
});

describe("an arrival", () => {
  const stock: BusinessStock = { ready: true, record: true, fromInvoices: 0, lines: [line("a", "Guinness", "Fennel & Hart", 5), line("b", "Mild", "Arbour", null)] };
  const guinness = stockLineKey("Guinness", "11 gal keg");

  it("says which line of an order left the list", () => {
    expect(onStockList({ lineKey: guinness }, stock.lines)).toBe(true);
    expect(onStockList({ lineKey: stockLineKey("Porter", "11 gal keg") }, stock.lines)).toBe(false);
  });

  it("replaces an order only with one that is not older, from an answer or from a read", () => {
    const sent = { ...order("o1", "Fennel & Hart", "sent", [["Guinness", 3]]), revision: 2 };
    const arrived = movedOrder(sent, "received", "2026-12-23T12:00:00Z", { [guinness]: 3 });
    const held = { ready: true, orders: [arrived, order("o2", "Arbour", "draft", [["Mild", 1]])] };
    // An answer that comes late, about the order as it was before it arrived, changes nothing.
    expect(withOrder(held, sent)).toEqual(held);
    // A read that was taken before the arrival keeps the arrival, and still says which orders the pub has.
    expect(withOrdersRead(held, { ready: true, orders: [sent] })).toEqual({ ready: true, orders: [arrived] });
    // The same revision or a later one replaces it: the server's own state of the order.
    const cancelled = { ...sent, status: "cancelled" as const, revision: 4 };
    expect(withOrdersRead(held, { ready: true, orders: [{ ...arrived, closedAt: "2026-12-23T12:00:05Z" }] }).orders[0]!.closedAt).toBe("2026-12-23T12:00:05Z");
    expect(withOrder(held, cancelled).orders[0]).toEqual(cancelled);
    expect(withOrdersRead(null, { ready: true, orders: [sent] }).orders).toEqual([sent]);
  });

  it("records what arrived on the order, short lines too, and reads whole packs only", () => {
    const sent = order("o1", "Fennel & Hart", "sent", [["Guinness", 3], ["Mild", 1]]);
    const closed = movedOrder(sent, "received", "2026-12-23T12:00:00Z", { [guinness]: 2 });
    expect(closed.lines.map((row) => row.received)).toEqual([2, 0]);
    expect(closed).toMatchObject({ status: "received", revision: 2, closedAt: "2026-12-23T12:00:00Z" });
  });
});

describe("the words of the record", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime("2026-12-24T12:00:00Z");
  });
  afterEach(() => { vi.useRealTimers(); });

  it("says each entry in plain words, with the order's day and the note as typed", () => {
    const orders = [{ id: "o1", createdAt: "2026-12-21T09:00:00Z" }];
    const say = (kind: string, tenths: number, more: { orderId?: string; note?: string } = {}) =>
      moveWords({ kind: kind as "count", tenths, orderId: more.orderId ?? null, note: more.note ?? null }, orders);
    expect(say("count", 25)).toBe("Counted 2.5");
    expect(say("delivery", 20, { orderId: "o1" })).toBe("Delivery, 2 packs, order of 21 Dec");
    expect(say("delivery", 10, { orderId: "gone" })).toBe("Delivery, 1 pack, from an order");
    expect(say("delivery", 25, { note: "Cash and carry" })).toBe("Delivery, 2.5 packs, Cash and carry");
    expect(say("waste", -3, { note: "Line clean" })).toBe("Waste, 0.3, Line clean");
    expect(say("sale", -0.113636)).toBe("Sold, 0.01");
    expect(say("sale", -0.01)).toBe("Sold, under 0.01");
    expect(say("sale", 0.113636)).toBe("Sale returned, 0.01");
    expect(say("correction", -5)).toBe("Taken off, 0.5");
  });

  it("says where an order stands", () => {
    expect(orderStateWords({ status: "draft", sentAt: null, closedAt: null })).toBe("Saved, not sent");
    expect(orderStateWords({ status: "sent", sentAt: "2026-12-21T23:30:00Z", closedAt: null })).toBe("Sent 21 Dec");
    expect(orderStateWords({ status: "received", sentAt: null, closedAt: "2026-12-23T09:00:00Z" })).toBe("Arrived 23 Dec");
    expect(orderStateWords({ status: "cancelled", sentAt: null, closedAt: "2026-06-30T23:30:00Z" })).toBe("Cancelled 1 Jul");
    vi.setSystemTime("2027-01-02T12:00:00Z");
    expect(orderStateWords({ status: "sent", sentAt: "2026-12-21T23:30:00Z", closedAt: null })).toBe("Sent 21 Dec 2026");
  });
});

it("keeps every supplier draft within the order limit without losing products", () => {
  const lines = Array.from({ length: 121 }, (_, n) => line(String(n), "Product " + n, "Brewery", 0));
  const { entries } = orderEntries(lines, [], "The Anchor", new Set());
  expect(entries.map((entry) => entry.kind === "draft" && entry.items.length)).toEqual([60, 60, 1]);
  expect(new Set(entries.map((entry) => entry.id)).size).toBe(3);
});
