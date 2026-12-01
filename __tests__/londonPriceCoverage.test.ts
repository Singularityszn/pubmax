import { describe, expect, it } from "vitest";

import {
  cheapestComparablePint,
  deduplicatePriceObservations,
  readLondonPricePage,
  type LondonPriceObservation,
} from "@/lib/harvest/londonPriceCoverage";

const menu = {
  venueId: "venue-test",
  sourceUrl: "https://example.com/menu",
  checkedAt: "2026-12-01T12:00:00Z",
  channel: "in-pub",
} as const;

describe("London price coverage", () => {
  it("keeps Alma rarebit as food even when the dish name includes Guinness", () => {
    const rows = readLondonPricePage("<h2>Food</h2><p>Guinness rarebit £7.00</p>", "html", menu);
    expect(rows).toEqual([expect.objectContaining({ item: "Guinness rarebit", kind: "food", pricePence: 700 })]);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("keeps Harrow's untraceable estimate apart from an independently sourced pint", () => {
    const legacy: LondonPriceObservation = {
      ...menu, kind: "drink", category: "beer", item: "Lager", pricePence: 460,
      serving: null, provenance: "untraceable-legacy", sourceUrl: null, currency: "GBP",
      offer: null, observedAt: null, channel: "unknown",
    };
    const [pint] = readLondonPricePage("<p>Carling pint £5.40</p>", "html", menu);
    expect(pint).toBeDefined();
    if (!pint) throw new Error("Missing Carling price");
    expect(cheapestComparablePint([legacy])).toBeNull();
    expect(deduplicatePriceObservations([legacy, pint])).toHaveLength(2);
    expect(cheapestComparablePint([legacy, pint])).toBe(pint);
  });

  it.each([["HALF", "PINT", "3.00", "5.00"], ["PINT", "HALF", "5.00", "3.00"]])(
    "matches the New Inn's %s and %s amounts to the printed columns",
    (first, second, cheaper, dearer) => {
      const rows = readLondonPricePage(
        `<h2>Draught</h2><table><tr><th>Drink</th><th>${first}</th><th>${second}</th></tr>
        <tr><td>Becks</td><td>£${cheaper}</td><td>£${dearer}</td></tr></table>`, "html", menu,
      );
      expect(rows).toHaveLength(2);
      expect(rows).toEqual(expect.arrayContaining([
        expect.objectContaining({ item: "Becks", serving: "half pint", pricePence: 300 }),
        expect.objectContaining({ item: "Becks", serving: "pint", pricePence: 500 }),
      ]));
      expect(cheapestComparablePint(rows)?.pricePence).toBe(500);
    },
  );

  it("keeps Golden Lion's £2.30 public ordering listing at unknown size", () => {
    const rows = readLondonPricePage(
      "<p>Not accepting online orders</p><h2>Beer</h2><p>Carlsberg £2.30</p>",
      "html", { ...menu, channel: "public-ordering" },
    );
    expect(rows).toEqual([expect.objectContaining({ pricePence: 230, serving: null, channel: "public-ordering" })]);
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("matches the New Inn's inline HALF and PINT labels without inheriting the first measure", () => {
    const rows = readLondonPricePage("<h2>Draughts</h2><li>Becks HALF £3.00 | PINT £5.00</li>", "html", menu);
    expect(rows.map(({ item, serving, pricePence }) => [item, serving, pricePence])).toEqual([
      ["Becks", "half pint", 300], ["Becks", "pint", 500],
    ]);
  });

  it("keeps Roxy's £4.80 timed pint deal out of the regular prices", () => {
    const rows = readLondonPricePage(
      "<h2>Draught</h2><p>Guinness pint £7.60</p><h2>Happy hour</h2>" +
      "<p>Camden draught pint £4.80 Tue–Fri 17:00–21:30; Sat 15:00–22:30</p>", "html", menu,
    );
    expect(rows).toContainEqual(expect.objectContaining({
      pricePence: 480, serving: "pint", offer: { terms: "Happy hour", times: "Tue–Fri 17:00–21:30; Sat 15:00–22:30" },
    }));
    expect(cheapestComparablePint(rows)?.pricePence).toBe(760);
  });

  it("links the Roxy FAQ price to the explicit happy hour schedule", () => {
    const rows = readLondonPricePage(
      "<h4>When is Happy Hour?</h4><p>Happy Hour runs: Tue–Fri 5:00pm–9:30pm and Sat 3:00pm–10:30pm.</p>" +
      "<h4>What deals are included in Happy Hour?</h4><p>Deals include 2 cocktails for £12, Camden draught pints for £4.80.</p>",
      "html", menu,
    );
    expect(rows).toContainEqual(expect.objectContaining({
      item: "Camden draught", pricePence: 480, serving: "pint",
      offer: { terms: "Happy Hour", times: "Tue–Fri 5:00pm–9:30pm; Sat 3:00pm–10:30pm" },
    }));
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("excludes a beer festival price from regular pint comparisons", () => {
    const rows = readLondonPricePage(
      "<p>Guest beers are £5 a pint during the beer festival.</p>", "html",
      { ...menu, sourceUrl: "https://example.com/beer-festival" },
    );
    expect(cheapestComparablePint(rows)).toBeNull();
  });

  it("keeps a Scotch egg from being classified as a whisky", () => {
    const rows = readLondonPricePage("<p>Classic Scotch egg £9.00</p>", "html", menu);
    expect(rows).toEqual([expect.objectContaining({ item: "Classic Scotch egg", kind: "food" })]);
  });

  it("deduplicates equivalent copies and retains channel and price conflicts", () => {
    const [walkIn] = readLondonPricePage("<p>Guinness pint £6.00</p>", "html", menu);
    if (walkIn?.provenance !== "first-party") throw new Error("Missing first-party Guinness price");
    const delivery = { ...walkIn, channel: "delivery" as const, pricePence: 550 };
    const conflict = { ...walkIn, sourceUrl: "https://example.org/menu", pricePence: 620 };
    const copy = { ...walkIn, sourceUrl: "https://example.org/copied-menu", provenance: "third-party-reported" as const };
    expect(deduplicatePriceObservations([copy, delivery, conflict, walkIn])).toEqual([walkIn, delivery, conflict]);
    expect(cheapestComparablePint([delivery, walkIn, conflict])).toBe(walkIn);
  });
});
