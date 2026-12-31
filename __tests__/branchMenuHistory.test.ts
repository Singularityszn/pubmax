import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { branchMenuWithPints, DrinkPricesSection } from "@/app/pubs/[id]/DrinkPricesSection";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { withoutEarlierMenuCopies } from "@/lib/menuPriceColumns";
import { pubDrinkAnchor } from "@/lib/pubDrinkAnchor.server";
import { withPubSentRows } from "@/lib/pubSentPrices.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { authoritativeBundleRows, isListedMenuRow, parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { venueMenuForInspector } from "@/lib/venueMenu";

const board: UkPriceBundleRow = {
  venueId: "venue-glw-16boh6l", name: "The Counting House", category: "beer", standing: "listed",
  publisher: "realalefinder.com", sourceUrl: "https://www.realalefinder.com/beerboard/?the-counting-house-glasgow",
  drinkLabel: "Belhaven 80 Shilling", servingSize: "Pint", priceGbp: 1.79, lane: "site-harvest",
  observedAt: "2026-12-20T13:00:00Z", basis: null, sampleSize: null,
};
const branch: UkPriceBundleRow = {
  ...board, lane: "listing-site", publisher: "Pintchecker", sourceUrl: "https://pintchecker.co.uk/venue/282",
  priceGbp: 1.99, observedAt: "2026-12-21",
};

describe("a branch menu and a rotating tap board", () => {
  it("keeps rotating measures dated, on their own branch and outside the ordinary pint list", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-1dyrfr0");
    const show = (input: UkPriceBundleRow[]) => renderToStaticMarkup(
      createElement(DrinkPricesSection, { prices: { status: "ready", rows: input } }),
    );
    const beast = rows.filter(row => row.drinkLabel === "Exmoor - Beast");
    expect(beast.map(row => [row.servingSize, row.priceGbp, row.menuOnly])).toEqual([
      ["Third pint", 1.06, true], ["Half pint", 1.60, true], ["Pint", 3.19, true],
    ]);
    expect(authoritativeBundleRows(beast)).toEqual([]);
    expect(beast.filter(isListedMenuRow)).toEqual([]);
    expect(parseUkPriceBundleRows(beast.map(row => ({ ...row, menuOnly: undefined })))).toEqual([]);
    expect(show(rows.filter(row => !row.guestAleVenueId))).not.toContain("Guest ales (");
    expect(show(beast)).not.toContain("Guest ales (");
    const menu = show(rows);
    const guest = menu.split("<summary>Guest ales (")[1]?.split("</details>")[0];
    expect(guest).toContain("27 December 2026");
    expect(guest).toContain("Exmoor - Beast");
    expect(guest).toMatch(/Third pint[^£]*£1\.06.*Half pint[^£]*£1\.60.*Pint[^£]*£3\.19/);
    expect(menu.split("<summary>Guest ales (")[0]).not.toContain("Exmoor - Beast");
    const pub = { id: "venue-1dyrfr0", name: "Rochester Castle" };
    const withHalf = (approvedAt: string) => show(withPubSentRows(pub, rows, [
      { field: "Exmoor - Beast, Half", priceGbp: 1.75, approvedAt },
    ])).split("<li").filter(item => item.includes("Exmoor - Beast")).map(item => item.split("</li>")[0]).join("");
    const newerHalf = withHalf("2026-12-28");
    expect(newerHalf).toContain("£1.75");
    expect(newerHalf).not.toContain("£1.60");
    expect(newerHalf).toContain("£1.06");
    expect(newerHalf).toContain("£3.19");
    const olderHalf = withHalf("2026-12-26");
    expect(olderHalf).toContain("£1.60");
    expect(olderHalf).not.toContain("£1.75");
    expect(show(rows.map(row => ({ ...row, sourceUrl: board.sourceUrl })))).not.toContain("Guest ales (");
    expect(show(rows.map(row => ({ ...row, venueId: board.venueId })))).not.toContain("Exmoor - Beast");
  });

  it("shows each serving at the newer price and keeps links to the superseded menu", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-mcr-1i5dod4");
    const name = "Wychwood - Hobgoblin Gold";
    const show = (input: UkPriceBundleRow[]) => renderToStaticMarkup(
      createElement(DrinkPricesSection, { prices: { status: "ready", rows: input } }),
    );
    const [regular, guest] = show(rows).split("<summary>Guest ales (");
    expect(regular).not.toContain(name);
    const ale = guest?.split(name)[1]?.split("</li>")[0];
    expect(ale).toMatch(/Third pint[^£]*£2\.00.*Half pint[^£]*£3\.00.*Pint[^£]*£4\.10/);
    expect(ale).toContain(pubDrinkAnchor(name, "Pint", "£2.40"));
    const later = rows.map(row => row.drinkLabel === name && !row.guestAleVenueId && row.servingSize === "Pint"
      ? { ...row, observedAt: "2026-12-28" } : row);
    const [newMenu, remaining] = show(later).split("<summary>Guest ales (");
    expect(newMenu).toContain(pubDrinkAnchor(name, "Pint", "£2.40"));
    const sizes = remaining?.split(name)[1]?.split("</li>")[0];
    expect(sizes).toContain("£3.00");
    expect(sizes).not.toContain("£4.10");
  });

  it("matches punctuation and spacing across menus without merging another beer or size", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-uk-w402155606");
    const show = (input: UkPriceBundleRow[]) => renderToStaticMarkup(
      createElement(DrinkPricesSection, { prices: { status: "ready", rows: input } }),
    );
    const [regular, guest] = show(rows).split("<summary>Guest ales (");
    expect(regular).not.toContain("Thornbridge Jaipur");
    expect(regular).toContain(pubDrinkAnchor("Thornbridge - Jaipur", "Third pint", "£0.80"));
    const ale = guest?.split("Thornbridge - Jaipur")[1]?.split("</li>")[0];
    expect(ale).toContain(pubDrinkAnchor("Thornbridge Jaipur", "Pint", "£2.69"));
    expect(ale).toMatch(/Half pint[^£]*£1\.20.*Pint[^£]*£2\.40/);
    const pint = rows.find(row => row.drinkLabel === "Thornbridge Jaipur" && row.servingSize === "Pint")!;
    const spaced = show([...rows.filter(row => row !== pint), { ...pint, drinkLabel: "Thornbridge  –   Jaipur" },
      { ...pint, drinkLabel: "Thornbridge Jaipur IPA" }]);
    expect(spaced).not.toContain("Thornbridge  –   Jaipur");
    expect(spaced).toContain("Thornbridge Jaipur IPA");
    const oak = await ukPriceBundleRowsFor("venue-uk-w1194233515");
    expect(show(oak.rows).match(/Twickenham - Small Batch Stout/g)).toHaveLength(1);
  });

  it("shows only the extra guest measures when the pub already lists the pint", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-1dyrfr0");
    const combined = branchMenuWithPints(rows, [
      { name: "Exmoor - Beast", price: 3.19, receipt: { publisher: null, observedOn: "2026-12-27" } },
    ]);
    expect(combined).not.toBeNull();
    const menu = renderToStaticMarkup(createElement(DrinkPricesSection, {
      prices: { status: "ready", rows }, branchMenu: combined!,
    }));
    const [regular, guest] = menu.split("<summary>Guest ales (");
    expect(regular).toContain("Exmoor - Beast");
    const line = guest?.split("Exmoor - Beast")[1]?.split("</li>")[0];
    expect(line).toContain("£1.06");
    expect(line).toContain("£1.60");
    expect(line).not.toContain("£3.19");
  });

  it("does not repeat an identical drink and measure from the pub’s main menu", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-uk-n523836688");
    const html = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows } }));
    const [regular, guest] = html.split("<summary>Guest ales (");
    expect(regular).toContain("Phoenix - Wobbly Bob");
    expect(guest).toContain("Phoenix - Comet");
    expect(guest).not.toContain("Phoenix - Wobbly Bob");
  });

  it("shows the latest reading of the same pint on the pub page, inspector and map", async () => {
    const id = board.venueId;
    const { rows } = await ukPriceBundleRowsFor(id);
    const readings = rows.filter(row => row.drinkLabel === board.drinkLabel && row.servingSize === "Pint");
    expect(readings.map(row => row.priceGbp).sort()).toEqual([1.79, 1.99]);
    const html = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows: readings } }));
    expect(html).not.toContain("£1.79");
    expect(html).toContain("£1.99");
    expect(html.match(/Belhaven 80 Shilling/g)).toHaveLength(1);
    const venue = { id, prices: [] };
    const updates = await curatedVenuePriceUpdatesFor(venue);
    const menu = venueMenuForInspector(venue, updates?.drink);
    expect(menu.filter(d => d.name === board.drinkLabel && d.servingSize === "Pint")).toMatchObject([
      { priceGbp: 1.99, provenance: { source: "Pintchecker", observedAt: "2026-12-27" } },
    ]);
    expect(runtimeBundlePricesForCategory(rows, "beer").listed?.priceGbp).toBe(1.99);
  });

  it("prefers a later day over either amount and keeps the board on the same day", () => {
    for (const changed of [{ ...branch, priceGbp: 1.69 }, branch]) {
      expect(withoutEarlierMenuCopies([board, changed])).toEqual([changed]);
      expect(withoutEarlierMenuCopies([changed, board])).toEqual([changed]);
    }
    for (const observedAt of ["2026-12-20", "2026-12-19"]) {
      const earlier = { ...branch, observedAt };
      expect(withoutEarlierMenuCopies([earlier, board])).toEqual([board]);
      expect(withoutEarlierMenuCopies([board, earlier])).toEqual([board]);
    }
  });

  it("keeps bottles, different products, operators, price columns and neighbouring pubs distinct", () => {
    for (const change of [
      { venueId: "venue-another" }, { category: "other" }, { drinkLabel: "Belhaven Best" },
      { servingSize: "Half pint" }, { servingSize: "Bottle" }, { servingSize: "unknown" },
      { priceColumn: 1 }, { publisher: "Example" }, { sourceUrl: "https://example.org/beerboard" },
      { sourceUrl: "https://www.realalefinder.com/beerboard/?test&other=1" },
    ]) {
      const different = { ...board, ...change };
      expect(withoutEarlierMenuCopies([different, branch])).toEqual([different, branch]);
    }
    expect(withoutEarlierMenuCopies([board, { ...branch, menuOnly: true }])).toEqual([board]);
    const vote = { ...board, lane: "drink-price-update" as const };
    expect(withoutEarlierMenuCopies([vote, branch])).toEqual([vote, branch]);
  });
});
