import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { iePriceRow, irishPricesByVenue } from "@/lib/iePriceRow";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { menuBasketItems, menuBasketSubtotalPence } from "@/lib/menuBasket";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { venueMenuNote } from "@/lib/menuTerms";
import { isAuthoritativeBundleRow, isListedMenuRow } from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

function entries(group: "batches" | "superseded") {
  const raw = readFileSync(`data/ie_prices/${group}/2026-12-29-irish-bars-and-cellars.jsonl`, "utf8");
  return raw.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
}
const additions = entries("batches");
const rowsFor = (id: string) => additions.filter((x) => x.venueId === id);
const greenMenu = readFileSync("data/ie_prices/batches/2026-12-31-donegal-and-green-bar.jsonl", "utf8")
  .trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>)
  .filter((row) => row.venueId === "venue-ie-w826248291");

it("uses the reviewed wine and shot names without admitting a changed price, venue or condition", () => {
  const selected = additions.filter((row) => /^(CLOS TUE-BOEUF|After Eight$|NV Paul Gosset, Le Montre|NV Ulysse Collin.*Drink-in only)/.test(String(row.drinkLabel)));
  expect(selected.length).toBeGreaterThan(4);
  const numberedCocktail = greenMenu.filter((row) => row.drinkLabel === "Too Much 10-10-20");
  expect(numberedCocktail).toHaveLength(1);
  for (const source of [...selected, ...numberedCocktail]) {
    expect(iePriceRow(source)).not.toBeNull();
    for (const patch of [{ priceEur: 1 }, { venueId: "venue-ie-n1" }, { sourceUrl: "https://example.invalid" },
      { drinkLabel: source.drinkLabel + " after 8pm" }, { terms: "with dinner" }, { sourceSection: "Friday only" }]) {
      expect(iePriceRow({ ...source, ...patch })).toBeNull();
    }
  }
});

const decemberMenus = readFileSync("data/ie_prices/batches/2026-12-31-dublin-tipperary-menus.jsonl", "utf8")
  .trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);

it("keeps both €8 Green Bar coffees distinct on the map and in the basket", async () => {
  const id = "venue-ie-w826248291";
  const { rows } = await iePriceBundleRowsFor(id);
  const menu = basePubMenu(id, rows);
  const basket = menuBasketItems(id, [], menu);
  const quantities: Record<string, number> = {};
  for (const name of ["Baileys Latte", "Irish Coffee"]) {
    expect(menu.filter((drink) => drink.name === name)).toMatchObject([
      { priceGbp: 8, provenance: { menuOnly: true } },
    ]);
    const items = basket.filter((item) => item.name === name);
    expect(items).toMatchObject([{ venueId: id, unitPence: 800 }]);
    expect(menuBasketSubtotalPence(basket, { [items[0]!.id]: 1 })).toBe(800);
    quantities[items[0]!.id] = 1;
  }
  expect(Object.keys(quantities)).toHaveLength(2);
  expect(menuBasketSubtotalPence(basket, quantities)).toBe(1600);
});

it("keeps the six seasonal drinks on the reviewed Green Bar menu only", () => {
  const rows = irishPricesByVenue([...greenMenu, ...decemberMenus]).get("venue-ie-w826248291")!;
  expect(rows).toHaveLength(85);
  const menu = venueDisplayMenuUpdates(rows);
  expect(menu).toHaveLength(rows.length);
  for (const drinkLabel of ["Baileys Latte", "Irish Coffee"]) {
    const coffee = rows.find((row) => row.drinkLabel === drinkLabel)!;
    expect(menu).toContainEqual(expect.objectContaining({ drinkName: drinkLabel, priceGbp: 8, menuOnly: true }));
    for (const patch of [{ sourceUrl: "https://example.invalid" }, { priceGbp: 7 }, { servingSize: "Pint" }]) {
      expect(venueDisplayMenuUpdates([{ ...coffee, ...patch }])).toEqual([]);
    }
  }
  const warmers = greenMenu.filter((row) => row.sourceSection === "Winter Warmers");
  expect(warmers).toHaveLength(6);
  for (const source of warmers) {
    expect(iePriceRow(source)?.menuOnly).toBe(true);
    for (const patch of [
      { venueId: "venue-ie-n1" }, { sourceUrl: "https://example.invalid" }, { observedAt: "2026-12-30" },
      { sourcePage: 3 }, { priceEur: 1 }, { drinkLabel: "New winter special" },
      { menuOnly: undefined, category: "beer", servingSize: "Pint" },
    ]) {
      expect(iePriceRow({ ...source, ...patch })).toBeNull();
    }
  }
});

it("shows the Dublin and Tipperary menus on the map without promoting them to comparisons", () => {
  const rows = decemberMenus.map((input) => iePriceRow(input)!);
  expect(rows).toHaveLength(62);
  expect(rows.every((row) => row?.menuOnly && !isAuthoritativeBundleRow(row))).toBe(true);
  const missing = rows.filter((row) => !venueDisplayMenuUpdates([row]).length);
  expect(missing.map((row) => row.drinkLabel)).toEqual([]);
  const coffee = rows.find((row) => row.drinkLabel === "Irish Coffee")!;
  for (const patch of [
    { venueId: "venue-ie-n1" }, { sourceUrl: "https://example.invalid" }, { priceGbp: 8.5 },
    { observedAt: "2026-12-30" }, { publisher: "example.invalid" }, { servingSize: "Pint" },
  ]) {
    expect(venueDisplayMenuUpdates([{ ...coffee, ...patch }])).toEqual([]);
  }
});

it("keeps the printed pb and Snipe wine sizes off the comparison list", () => {
  const selected = additions.filter((row) => row.servingSize === "pb" || row.servingSize === "Snipe");
  expect(selected).toHaveLength(11);
  const cottage = decemberMenus.filter((row) => row.venueId === "venue-ie-w466122827" && row.servingSize === "Snipe");
  expect(cottage).toHaveLength(2);
  const green = greenMenu.filter((row) => row.servingSize === "Snipe");
  expect(green).toHaveLength(1);
  for (const input of [...selected, ...cottage, ...green]) {
    const row = iePriceRow(input)!;
    expect(row).not.toBeNull();
    expect(row.servingSize).toBe(input.servingSize);
    expect(isListedMenuRow(row)).toBe(true);
    expect(isAuthoritativeBundleRow(row)).toBe(false);
    expect(venueDisplayMenuUpdates([row])).toHaveLength(1);
    for (const patch of [
      { venueId: "venue-ie-n1" }, { sourceUrl: "https://example.invalid" }, { priceGbp: 8.5 },
      { observedAt: "2026-12-30" }, { publisher: "example.invalid" }, { drinkLabel: "House wine" },
    ]) {
      expect(isListedMenuRow({ ...row, ...patch })).toBe(false);
    }
    if (input.servingSize === "pb") {
      for (const patch of [{ menuOnly: undefined }, { package: "Bottle" }, { category: "beer" }, { terms: "after 7pm" }]) {
        expect(iePriceRow({ ...input, ...patch })).toBeNull();
      }
    }
  }
  const prosecco = rowsFor("venue-ie-n697570678").filter((r) => r.drinkLabel === "PROSECCO SPUMANTE");
  expect(prosecco.map((x) => [x.servingSize, x.priceEur])).toEqual([["Bottle", 42.5], ["Snipe", 9.5]]);
});

it("shows the terms with the drinks without assuming a discounted single price", () => {
  const taylors = rowsFor("venue-ie-n9925226609");
  expect(taylors).toHaveLength(31);
  expect(taylors.every((r) => r.menuOnly)).toBe(true);
  expect(venueMenuNote("venue-ie-n9925226609")).toMatch(/20%.*Sunday to Thursday.*bank holiday Sundays/);
  expect(venueMenuNote("venue-ie-n12339780852")).toMatch(/€15.*takeaway.*only/i);
  expect(venueMenuNote("venue-ie-n697570678")).toMatch(/10%.*five/);
  expect(venueMenuNote("venue-ie-w1050331704")).toMatch(/9am.*€0.60/);
  expect(venueMenuNote("venue-ie-w177705346")).toContain("breakfast");
  expect(venueMenuNote("venue-ie-n5008337294")).toContain("pb");
});

it("keeps the Cork drink-in list separate, including its two magnums and five litre bottles", () => {
  const cellar = rowsFor("venue-ie-n12339780852");
  expect(cellar).toHaveLength(510);
  expect(cellar.filter((r) => r.servingSize === "Magnum").map((r) => r.priceEur).sort()).toEqual([210, 240]);
  expect(cellar.filter((r) => r.servingSize === "1 litre")).toHaveLength(5);
  for (const item of cellar) {
    const row = iePriceRow(item)!;
    expect(row).not.toBeNull();
    expect(isAuthoritativeBundleRow(row)).toBe(false);
    expect(venueDisplayMenuUpdates([row])).toHaveLength(1);
  }
});

it("keeps dinner, breakfast and winter drinks on the individual menu only", () => {
  const title = new Set(["BIRDHOUSE IRISH COFFEE", "BLACK BARREL HOT APPLE TODDY", "HOT PORT", "HOT WHISKEY", "IRISH COFFEE"]);
  const dinner = rowsFor("venue-ie-n2688905835").filter((r) => r.sourceUrl === "https://thestrand.ie/food-menus/");
  const winter = rowsFor("venue-ie-n1263991636").filter((r) => title.has(String(r.drinkLabel)));
  const breakfast = additions.filter((r) => String(r.sourceUrl).includes("breakfast-menu"));
  expect(dinner).toHaveLength(9);
  expect(winter).toHaveLength(5);
  expect(breakfast).toHaveLength(29);
  for (const item of [...dinner, ...winter, ...breakfast]) {
    const row = iePriceRow(item)!;
    expect(isListedMenuRow(row)).toBe(true);
    expect(isAuthoritativeBundleRow(row)).toBe(false);
    expect(venueDisplayMenuUpdates([row])).toHaveLength(1);
  }
  const juice = rowsFor("venue-ie-w177705346").filter((r) => /orange juice/i.test(String(r.drinkLabel)));
  expect(juice).toHaveLength(2);
  expect(juice.map((r) => [r.drinkLabel, r.priceEur])).toEqual(expect.arrayContaining([
    ["Orange Juice (breakfast)", 3.95], ["Orange Juice (drinks menu)", 3.5],
  ]));
  expect(venueMenuNote("venue-ie-n2688905835")).toContain("4pm");
});

it("retains every drink in the menu and the basket, without assigning old scores to other products", async () => {
  const prior = irishPricesByVenue(entries("superseded"));
  for (const id of new Set(additions.map((r) => String(r.venueId)))) {
    const { rows } = await iePriceBundleRowsFor(id);
    const drinks = basePubMenu(id, rows);
    const basket = menuBasketItems(id, [], drinks);
    expect(new Set(basket.map((entry) => entry.id)).size).toBe(basket.length);
    for (const price of rowsFor(id)) {
      const row = iePriceRow(price)!;
      expect(row, String(price.drinkLabel)).not.toBeNull();
      expect(drinks.some((d) => d.name === row.drinkLabel && d.priceGbp === price.priceEur &&
        d.provenance.sourceUrl === row.sourceUrl && d.servingSize === row.servingSize), row.drinkLabel).toBe(true);
      expect(basket.some((e) => e.name === row.drinkLabel && e.unitPence === Math.round(row.priceGbp * 100) &&
        e.evidence.url === row.sourceUrl), row.drinkLabel).toBe(true);
    }
    for (const old of basePubMenu(id, prior.get(id) ?? [])) {
      expect(drinks.some((d) => d.id === old.id || d.previousRatings?.some((p) => p.id === old.id))).toBe(false);
    }
  }
});
