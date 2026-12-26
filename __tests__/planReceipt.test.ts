import { describe, expect, it } from "vitest";

import { planReceipt } from "@/lib/planReceipt";

const stops = [{ venueName: "The Lamb" }, { venueName: "The Harp" }, { venueName: "The Cross Keys" }];
const site = "https://pubmaxxing.com";

describe("the Round Receipt", () => {
  it("prices every stop in the plan's drink and totals a head", () => {
    const receipt = planReceipt({ title: "Covent Garden crawl", drinkName: "Pints", stops, prices: [620, 580, 700], site });
    expect(receipt.rows).toEqual([
      { label: "1 The Lamb", price: "£6.20" },
      { label: "2 The Harp", price: "£5.80" },
      { label: "3 The Cross Keys", price: "£7.00" },
    ]);
    expect(receipt.total).toEqual({ label: "A head", price: "£19.00" });
    expect(receipt.cheapest).toBe("The Harp");
    expect(receipt.drinkLine).toBe("Pints at each stop");
    expect(receipt.summary).toBe("Covent Garden crawl: 3 stops, £19.00 a head.");
    expect(JSON.stringify(receipt)).not.toMatch(/20\d\d|Mon|Tue|Wed|Thu|Fri|Sat|Sun/);
  });

  it("says No price yet for an unpriced stop and counts only the priced stops", () => {
    const receipt = planReceipt({ title: "Wine night", drinkName: "Wine", stops, prices: [550, null, 600], site });
    expect(receipt.rows[1]).toEqual({ label: "2 The Harp", price: "No price yet" });
    expect(receipt.total).toEqual({ label: "2 priced stops", price: "£11.50" });
    expect(receipt.cheapest).toBe("The Lamb");
    expect(receipt.summary).toBe("Wine night: 3 stops, £11.50 for 2 priced stops.");
  });

  it("keeps each currency on a mixed receipt and compares only like currencies", () => {
    const dublin = { venueId: "venue-ie-w294962764", venueName: "The Temple Bar" };
    const belfast = { venueId: "venue-uk-w480852126", venueName: "The Belfast Empire Music Hall" };
    const input = { title: "Two stops", drinkName: "Pints", stops: [dublin, belfast], prices: [863, 690], site };
    const receipt = planReceipt(input);
    expect(receipt.rows.map((row) => row.price)).toEqual(["€8.63", "£6.90"]);
    expect(receipt.total.price).toBeNull();
    expect(receipt.cheapest).toBeNull();
    expect(planReceipt({ ...input, stops: [dublin], prices: [863] }).total.price).toBe("€8.63");
  });

  it("never invents a total or a cheapest stop", () => {
    const receipt = planReceipt({ title: "Gin night", drinkName: "Gin", stops, prices: [null, null, null], site });
    expect(receipt.total).toEqual({ label: "No prices yet", price: null });
    expect(receipt.cheapest).toBeNull();
    expect(receipt.summary).toBe("Gin night: 3 stops, no prices yet.");
  });
});
