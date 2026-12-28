// The order maths for a pub's stock list. Amounts are packs in tenths.

import { describe, expect, it } from "vitest";

import { cleanStockLine, orderDrafts, packsToOrder, readTypedTenths, stockLinesFromCosts, type StockLine } from "@/lib/pubStock";

const line = (id: string, patch: Partial<StockLine>): StockLine =>
  ({ id, name: id, supplier: "Fennel & Hart", pack: "11 gal keg", parTenths: 20, tied: false, countTenths: null, countedAt: null, ...patch });

describe("what to order", () => {
  it("orders whole packs back to par, and nothing for a line at par, over par or not counted", () => {
    const order = (parTenths: number, countTenths: number | null) => packsToOrder({ parTenths, countTenths });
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
      line("Guinness", { countTenths: 4 }),
      line("House red", { supplier: "Vine Yard", pack: "6 x 75 cl", parTenths: 30, countTenths: 10 }),
      line("Tidewater Best", { supplier: "fennel & hart ", pack: "9 gal firkin", countTenths: 15 }),
      line("Landlord's Lager", { supplier: "Fennel & Hart", tied: true, countTenths: 0 }),
      line("Full", { countTenths: 20 }),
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
