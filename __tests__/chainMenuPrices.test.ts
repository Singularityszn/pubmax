// What a chain menu page is allowed to yield.
//
// The lane returns nothing today, so these are the tests that prove it would
// work the day a chain publishes a price: an untested harvester that yields
// zero is indistinguishable from a broken one.

import { describe, expect, it } from "vitest";

import {
  CHAIN_PINT_MAX_GBP,
  CHAIN_PINT_MIN_GBP,
  cheapestStatedPint,
  cheapestStatedPintRow,
  coverageLine,
  pageText,
  readChainPintPrices,
} from "@/lib/harvest/chainMenuPrices";

const menuPage = (body: string) => `<!doctype html><html><head>
  <style>.price::after{content:"£9.99"}</style>
  <script>window.__DATA__={"price":"£3.33"}</script>
  </head><body>${body}</body></html>`;

describe("reading a chain menu page", () => {

  it("counts an unmeasured draught beer as a pint and keeps packaged beer out", () => {
    const draught = readChainPintPrices(menuPage("<h2>Draught</h2><p>Carling £4.50</p><p>Guinness £5.20</p>" +
      "<p>Camden Hells £5.90</p><p>London Pride £5.10</p>"));
    expect(cheapestStatedPintRow(draught)).toEqual({ priceGbp: 4.5, drinkLabel: "Carling", servingSize: "unknown" });
    const menu = "<h2>Bottles</h2><p>SOL (330ml) £4.60</p><p>Guinness £3.00</p>" +
      "<h2>On Draught</h2><p>Peroni £4.90</p>";
    const reading = readChainPintPrices(menuPage(menu));
    expect(reading.kept.map((row) => row.servingSize)).toEqual(["330ml", "bottle", "unknown"]);
    expect(cheapestStatedPintRow(reading)?.drinkLabel).toBe("Peroni");
  });

  it("never reads a price out of a script or a stylesheet", () => {
    // The £9.99 in CSS and the £3.33 in a script are not things the page states
    // to a reader, and a harvester that took them would be quoting our own
    // markup back at a pub.
    const text = pageText(menuPage("<li>Guinness, pint £6.20</li>"));
    expect(text).not.toContain("9.99");
    expect(text).not.toContain("3.33");
    expect(text).toContain("£6.20");
  });

  it("drops a figure with no drink word beside it", () => {
    const reading = readChainPintPrices(menuPage("<p>Room hire from £8.00 per hour</p>"));
    expect(reading.kept).toHaveLength(0);
    expect(reading.drops).toContain("no-drink-word-nearby");
  });

  it("drops a figure outside the pint band in either direction", () => {
    const cheap = readChainPintPrices(menuPage("<li>Lager £0.50</li>"));
    const dear = readChainPintPrices(menuPage("<li>Ale £99.00</li>"));
    expect(cheap.kept).toHaveLength(0);
    expect(dear.kept).toHaveLength(0);
    expect(CHAIN_PINT_MIN_GBP).toBeLessThan(CHAIN_PINT_MAX_GBP);
  });

  it("takes the cheapest stated pint as the pub's own figure", () => {
    const reading = readChainPintPrices(
      menuPage("<li>Guinness pint £6.80</li><li>Carling pint £5.40</li><li>IPA pint £6.10</li>"),
    );
    expect(reading.kept).toHaveLength(3);
    expect(cheapestStatedPint(reading)).toBe(5.4);
  });

  it("answers null for the cheapest pint on a page that states none", () => {
    expect(cheapestStatedPint({ kept: [], drops: ["no-price-on-page"] })).toBeNull();
  });

  it("does not read a bitter lemon mixer as a pint", () => {
    const reading = readChainPintPrices(
      menuPage("<p>Bosford Rose, try with Britvic Bitter Lemon £7.25</p>"),
    );
    expect(reading.kept).toHaveLength(0);
  });
});

describe("the coverage line", () => {
  it("prints a zero city rather than rounding it away", () => {
    expect(coverageLine({ city: "bristol", pagesRead: 12, venuesPriced: 0, pagesWithNoPrice: 12 })).toBe(
      "bristol: 0 venues priced from 12 page(s) read, 12 stating no price",
    );
  });
});
