// The order maths for a pub's stock list. Amounts are packs in tenths.

import { describe, expect, it } from "vitest";

import {
  cleanStockLine, cleanStockMove, handStockMove, movedSinceCount, onHandTenths, orderDrafts, packsToOrder, readTypedTenths, stockLinesFromCosts,
  type StockLine, type StockMove, type StockMoveKind,
} from "@/lib/pubStock";

/** A line that holds `onHandTenths` now. The last count is not what an order reads. */
const line = (id: string, patch: Partial<StockLine>): StockLine => ({
  id, name: id, supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false,
  countTenths: patch.onHandTenths === undefined || patch.onHandTenths === null ? null : 99, countedAt: null, onHandTenths: null, lastMove: 0, ...patch,
});
const moves = (...list: [StockMoveKind, number][]) => list.map(([kind, tenths]) => ({ kind, tenths }));

describe("what a line holds now", () => {
  it("is the last count plus the moves after that count", () => {
    const held = (count: number | null, ...list: [StockMoveKind, number][]) => onHandTenths(count, movedSinceCount(moves(...list)));
    expect(held(14)).toBe(14);
    expect(held(14, ["delivery", 20], ["waste", -5], ["sale", -3], ["correction", 2])).toBe(28);
    // A count starts again: nothing before it moves the line.
    expect(held(14, ["delivery", 20], ["sale", -40], ["count", 14], ["delivery", 10])).toBe(24);
    expect(held(14, ["delivery", 20], ["count", 14])).toBe(14);
    // A count made before the record of moves began has no `count` move, so every move is after it.
    expect(held(14, ["delivery", 10])).toBe(24);
  });

  it("stays not counted before the first count, never goes under zero and reads in whole tenths", () => {
    expect(onHandTenths(null, movedSinceCount(moves(["delivery", 20])))).toBeNull();
    expect(onHandTenths(5, movedSinceCount(moves(["sale", -9])))).toBe(0);
    // 88 pints leave a keg at about a hundredth of a keg each.
    expect(onHandTenths(20, movedSinceCount(moves(...Array.from({ length: 88 }, (): [StockMoveKind, number] => ["sale", -0.113636]))))).toBe(10);
    // 200 pints are 22.7272 tenths, the sum the table gives, and what the line holds is a whole tenth for the screen.
    const pints = moves(...Array.from({ length: 200 }, (): [StockMoveKind, number] => ["sale", -0.113636]));
    expect(movedSinceCount(pints)).toBe(-22.7272);
    expect(onHandTenths(31, movedSinceCount(pints.slice(0, 1)))).toBe(31);
  });

  it("keeps a move only when its amount fits its kind", () => {
    const move = (patch: Partial<StockMove>): StockMove => ({ lineKey: "guinness|11 gal keg", kind: "delivery", tenths: 20, key: "tab:0007:1", ...patch });
    const order = "b3400000-0000-4000-8000-000000000001";
    const delivered = { orderId: order, key: `order:${order}` };
    expect(cleanStockMove(move({ ...delivered, note: " Two kegs  short " }))).toEqual(move({ ...delivered, note: "Two kegs short" }));
    expect(cleanStockMove(move({ kind: "sale", tenths: -0.1136364 }))).toEqual(move({ kind: "sale", tenths: -0.113636 }));
    expect(cleanStockMove(move({ kind: "correction", tenths: -3 }))).toEqual(move({ kind: "correction", tenths: -3 }));
    // A sale above zero is a returned sale: a drink that came off a tab goes back on its line.
    expect(cleanStockMove(move({ kind: "sale", tenths: 0.113636 }))).toEqual(move({ kind: "sale", tenths: 0.113636 }));
    for (const bad of [move({ tenths: 0 }), move({ tenths: -1 }), move({ kind: "waste", tenths: 5 }), move({ kind: "sale", tenths: 0 }),
      move({ kind: "correction", tenths: 0 }), move({ tenths: 9991 }), move({ tenths: Number.NaN }), move({ lineKey: "" }),
      move({ kind: "waste", tenths: -5, ...delivered }), move({ orderId: "order-1" }), move({ kind: "count" as StockMove["kind"], tenths: 5 }),
      // An `order:` key is the delivery of that order and of no other move.
      move({ orderId: order }), move({ key: `order:${order}` }), move({ orderId: order, key: "order:b3400000-0000-4000-8000-000000000002" }),
      // A `count:` key is a count's, and a count is not a move this cleans.
      move({ key: "count:0b6f6c1e-0001" }), move({ kind: "sale", tenths: -1, key: "count:0b6f6c1e-0001" }),
      // A key names one attempt: no key, a short one or one with a space is not a key.
      move({ key: undefined as unknown as string }), move({ key: "short" }), move({ key: "two words here" }), move({ key: "k".repeat(121) })]) {
      expect(cleanStockMove(bad)).toBeNull();
    }
  });

  it("reads a delivery or waste typed by hand as whole tenths, and takes waste away", () => {
    const LINE = { id: "a3330000-0000-4000-8000-000000000010", lineKey: "guinness|11 gal keg" };
    const key = "0b6f6c1e-attempt";
    expect(handStockMove(LINE, { kind: "delivery", tenths: 20, key })).toEqual({ lineKey: "guinness|11 gal keg", lineId: LINE.id, kind: "delivery", tenths: 20, key });
    expect(handStockMove(LINE, { kind: "waste", tenths: 5, note: "Fobbing", key }))
      .toEqual({ lineKey: "guinness|11 gal keg", lineId: LINE.id, kind: "waste", tenths: -5, note: "Fobbing", key });
    expect(handStockMove(LINE, { kind: "delivery", tenths: 20 })).toBeNull();
    // A key of an order's delivery or a tab's sale is never typed by hand: it would stop that delivery or sale from being booked.
    for (const taken of ["order:b3400000-0000-4000-8000-000000000001", "order:anything", "tab:0007:1", "count:0b6f6c1e-0001"]) expect(handStockMove(LINE, { kind: "delivery", tenths: 20, key: taken })).toBeNull();
    for (const bad of [{ kind: "sale", tenths: 5 }, { kind: "count", tenths: 5 }, { kind: "correction", tenths: 5 }, { kind: "waste", tenths: -5 },
      { kind: "delivery", tenths: 0 }, { kind: "delivery", tenths: 2.5 }, { kind: "delivery", tenths: "20" }, { kind: "delivery", tenths: 20, note: 7 }, null]) {
      expect(handStockMove(LINE, bad)).toBeNull();
    }
  });
});

describe("what to order", () => {
  it("orders whole packs back to par, and nothing for a line at par, over par or not counted", () => {
    const order = (parTenths: number, onHand: number | null) => packsToOrder({ parTenths, countTenths: null, onHandTenths: onHand });
    // A server from before the record of moves sends no `onHandTenths`. The line then holds its last count.
    expect(packsToOrder({ parTenths: 30, countTenths: 4 })).toBe(3);
    expect(packsToOrder({ parTenths: 30, countTenths: null })).toBeNull();
    expect(order(20, 0)).toBe(2);
    expect(order(20, 4)).toBe(2);
    expect(order(20, 10)).toBe(1);
    expect(order(20, 19)).toBe(1);
    expect(order(20, 20)).toBe(0);
    expect(order(20, 35)).toBe(0);
    expect(order(5, 4)).toBe(1);
    expect(order(20, null)).toBeNull();
  });

  it("drafts one message for each supplier and keeps the landlord's lines apart", () => {
    const drafts = orderDrafts([
      line("Guinness", { onHandTenths: 4 }),
      line("House red", { supplier: "Vine Yard", pack: "6 x 75 cl", parTenths: 30, onHandTenths: 10 }),
      line("Tidewater Best", { supplier: "fennel & hart ", pack: "9 gal firkin", onHandTenths: 15 }),
      line("Landlord's Lager", { supplier: "Fennel & Hart", tied: true, onHandTenths: 0 }),
      line("Full", { onHandTenths: 20 }),
      line("Uncounted", {}),
    ], "The Lamb");
    expect(drafts.map((draft) => [draft.supplier, draft.items.map((item) => `${item.packs} ${item.name}`)])).toEqual([
      ["Fennel & Hart", ["2 Guinness", "1 Tidewater Best"]],
      ["Vine Yard", ["2 House red"]],
      [null, ["2 Landlord's Lager"]],
    ]);
    expect(drafts[0]?.message).toBe("Order from The Lamb\n\n2 x Guinness, 11 gal keg\n1 x Tidewater Best, 9 gal firkin");
  });

  it("reads a typed amount in tenths and refuses anything else", () => {
    expect([readTypedTenths("2"), readTypedTenths("2.5"), readTypedTenths("0,5"), readTypedTenths(" 12 ")]).toEqual([20, 25, 5, 120]);
    for (const typed of ["", "2.55", "-1", "two", "1e3", "1000"]) expect(readTypedTenths(typed)).toBeNull();
  });

  it("keeps a line only when every part is there", () => {
    const good = { name: " Guinness ", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false };
    expect(cleanStockLine(good)).toEqual({ ...good, name: "Guinness" });
    for (const bad of [{ ...good, name: " " }, { ...good, supplier: "" }, { ...good, pack: "" }, { ...good, parTenths: 0 },
      { ...good, parTenths: 2.5 }, { ...good, parTenths: 10_000 }, { ...good, tied: "yes" }, null, "Guinness"]) {
      expect(cleanStockLine(bad)).toBeNull();
    }
  });

  it("starts a list from invoice products the list does not hold, one line for each", () => {
    const products = [
      { product: "Guinness", pack: "11 gal keg", supplier: "Fennel & Hart" },
      { product: "guinness", pack: "11 Gal Keg", supplier: "Fennel & Hart" },
      { product: "House red", pack: "6 x 75 cl", supplier: "Vine Yard" },
    ];
    expect(stockLinesFromCosts(products, [{ name: "House Red", pack: "6 x 75 cl" }])).toEqual([
      { name: "Guinness", supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 10, tied: false },
    ]);
  });
});
