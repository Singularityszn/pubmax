import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { isBeerPintBundleRow, listedBeerPintRow } from "@/lib/beerPintServing";
import { isStatedLivePintBundleRow } from "@/lib/priceRowEligibility.mjs";
import { drinkMenuKey } from "@/lib/drinkMenuIdentity";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { iePriceRow, irishPricesByVenue } from "@/lib/iePriceRow";
import { menuBasketItems, menuBasketSubtotalPence } from "@/lib/menuBasket";
import { venueMenuNote } from "@/lib/menuTerms";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

function batch(group: "batches" | "superseded") {
  const text = readFileSync("data/ie_prices/" + group + "/2026-12-29-irish-operator-editions.jsonl", "utf8");
  return text.trimEnd().split("\n").map((s) => JSON.parse(s) as Record<string, unknown>);
}
const additions = batch("batches");

it("counts the single Daiquiri line and both margaritas at Kee’s Hotel Bar", async () => {
  const id = "venue-ie-n13137975585";
  const { rows } = await iePriceBundleRowsFor(id);
  const menu = basePubMenu(id, rows);
  expect(menu).toHaveLength(11);
  expect(new Set(menuBasketItems(id, [], menu).map(item => item.id)).size).toBe(11);
  expect(menu.every(item => item.priceGbp === 12 && item.servingSize === "Not stated")).toBe(true);
  expect(menu.filter(item => item.name.endsWith("Daiquiri")).map(item => item.name))
    .toEqual(["Strawberry/Mango/Passion Fruit Daiquiri"]);
  expect(menu.filter(item => item.name.endsWith("Margarita")).map(item => item.name).sort())
    .toEqual(["Classic Margarita", "Strawberry Margarita"]);
  expect(venueMenuNote(id)).toContain("7 April 2026");
  expect(currentBaseListedPint(rows)).toBeNull();
});

it("lists each Greystones serving once and keeps the smaller Frizzante separate", async () => {
  const id = "venue-ie-n8986676856";
  const { rows } = await iePriceBundleRowsFor(id);
  const menu = basePubMenu(id, rows);
  expect(menu).toHaveLength(39);
  expect(new Set(menuBasketItems(id, [], menu).map(item => item.id)).size).toBe(39);
  const pours = menu.filter(item => item.name === "Porta Leone Frizzante");
  expect(pours.map(item => [item.servingSize, item.priceGbp]).sort()).toEqual([
    ["Bottle", 35], ["Snipe", 10],
  ]);
  const snipe = rows.find(row => row.servingSize === "Snipe")!;
  expect(venueDisplayMenuUpdates([{ ...snipe, priceGbp: 35 }])).toHaveLength(0);
  expect(currentBaseListedPint(rows)).toBeNull();
  const danns = (await iePriceBundleRowsFor("venue-ie-n5418953112")).rows;
  expect(danns.some(row => row.sourceUrl === snipe.sourceUrl)).toBe(false);
});

it("shows The Vintage once at Reidy's and keeps the mocktail and menu conditions", async () => {
  const id = "venue-ie-n6859936150";
  const menu = basePubMenu(id, (await iePriceBundleRowsFor(id)).rows);
  expect(menu).toHaveLength(15);
  expect(menu.filter(item => item.name === "The Vintage")).toMatchObject([{ priceGbp: 14 }]);
  expect(menu.find(item => item.name === "Gin & Elderflower Spritz (Tanqueray 0.0)"))
    .toMatchObject({ category: "alcohol-free", priceGbp: 9 });
  expect(venueMenuNote(id)).toContain("18 and over");
  expect(venueMenuNote(id)).toContain("on request");
});

it("checks the full title, edition, serving and price before accepting a name that sounds like a deal", () => {
  const titles = new Set(["WHIPLASH – SETTING SUN", "WHIPLASH – MUTINY AFTER MIDNIGHT",
    "After hours Hazy Pale Ale - 4.2%", "Nikka Whisky from The Barrel", "Nikka from The Barrel, Japan", "The After 8", "MON AMOUR"]);
  const readings = additions.filter((row) => titles.has(String(row.drinkLabel)));
  expect(readings).toHaveLength(8);
  for (const row of readings) {
    const price = iePriceRow(row);
    expect(price).not.toBeNull();
    expect(venueDisplayMenuUpdates([price!])).toHaveLength(1);
    for (const changed of [
      { terms: "Tables of six" }, { offer: "Friday" }, { sourceSection: "Guests only" }, { conditional: true },
      { drinkLabel: row.drinkLabel + " with a meal" }, { venueId: "venue-ie-n1" }, { observedAt: "2026-12-28" },
      { sourceUrl: "https://example.invalid/" }, { priceEur: Number(row.priceEur) + 1 },
    ]) expect(iePriceRow({ ...row, ...changed })).toBeNull();
  }
});

it("recognises the five specialty coffees only on their reviewed menus", () => {
  const names = ["Rose Machiatto", "Café Candy", "Viennese", "Sweet Espresso", "Iced Latte Macchiato"];
  const coffees = additions.filter((r) => names.includes(String(r.drinkLabel)));
  expect(coffees).toHaveLength(5);
  for (const input of coffees) {
    const row = iePriceRow(input)!;
    expect(venueDisplayMenuUpdates([row])).toHaveLength(1);
    for (const changed of [{ priceGbp: 1 }, { servingSize: "Bottle" }, { venueId: "venue-ie-n1" }]) {
      expect(venueDisplayMenuUpdates([{ ...row, ...changed }])).toEqual([]);
    }
  }
});

it("keeps a beer ending in Can separate from a canned drink", () => {
  const hope = additions.find((r) => r.drinkLabel === "Hope - Pass If You Can")!;
  const pint = iePriceRow(hope)!;
  expect(pint).toMatchObject({ assumedPint: true, servingSize: "Pint" });
  expect(isBeerPintBundleRow(pint)).toBe(true);
  expect(listedBeerPintRow(pint)).toBe(true);
  expect(currentBaseListedPint([pint])?.priceGbp).toBe(8.5);
  expect(isStatedLivePintBundleRow(pint)).toBe(false);
  expect(isBeerPintBundleRow({ ...pint, priceGbp: 1.99 })).toBe(false);
  expect(listedBeerPintRow({ ...pint, priceColumn: 1 })).toBe(false);
  for (const diff of [
    { category: "cider" },
    { drinkLabel: "Hope - Pass If You Can (can)" }, { servingSize: "330ml can" },
    { menuOnly: true },
  ]) {
    const changed = { ...pint, ...diff };
    expect(isBeerPintBundleRow(changed)).toBe(false);
    expect(listedBeerPintRow(changed)).toBe(false);
  }
  const can = iePriceRow({ ...hope, servingSize: "330ml can", originalServing: "330ml can",
    package: "Can", assumedPint: false, sizeBasis: "printed" });
  expect(can?.assumedPint).not.toBe(true);
  expect(iePriceRow({ ...hope, conditional: true })).toBeNull();
});

it("keeps the fridge selection on the menu and off the draught pin", async () => {
  const id = "venue-ie-w52304330";
  const rows = (await iePriceBundleRowsFor(id)).rows;
  const names = ["Augustiner Helles", "Bitburger GF", "Fruh Radler", "Weihenstephaner Heffe weissbier"];
  const options = basePubMenu(id, rows);
  const fridge = rows.filter((row) => names.includes(row.drinkLabel ?? ""));
  expect(fridge).toHaveLength(4);
  for (const drink of fridge) {
    expect(drink).toMatchObject({ servingSize: "Not stated", menuOnly: true });
    expect(drink.assumedPint).not.toBe(true);
    expect(isBeerPintBundleRow(drink)).toBe(false);
    expect(options.some((r) => r.name === drink.drinkLabel && r.priceGbp === drink.priceGbp)).toBe(true);
  }
  const pints = rows.filter(isBeerPintBundleRow).map((row) => row.priceGbp);
  expect(Math.min(...pints)).toBe(6.8);
});

it("does not reuse a score for a different product that had the same short name", async () => {
  const retired = irishPricesByVenue(batch("superseded"));
  for (const [id, label, oldPrice, nextPrice] of [
    ["venue-ie-w372124632", "Espresso", 3.5, 2],
    ["venue-ie-n598519953", "Heineken", 5.7, 6.7],
    ["venue-ie-n598519953", "Peroni", 5.7, 6.7],
    ["venue-ie-n2860454401", "Bulmers", 7.2, 7],
    ["venue-ie-n10001219786", "Bulmers", 5, 4.9],
  ] as const) {
    const old = basePubMenu(id, retired.get(id) ?? [])
      .find((r) => r.name === label && r.priceGbp === oldPrice);
    expect(old).toBeDefined();
    const current = basePubMenu(id, (await iePriceBundleRowsFor(id)).rows);
    expect(current.some((r) => r.name.includes(label) && r.priceGbp === nextPrice)).toBe(true);
    expect(current.some((r) => r.id === old!.id || r.previousRatings?.some((ref) => ref.id === old!.id))).toBe(false);
  }
});

it("charges each measure separately when coffee or alcohol-free servings keep a product rating", async () => {
  for (const [id, product, prices] of [
    ["venue-ie-w33911481", "Heineken 0.0", [550, 650]],
    ["venue-ie-w80567253", "Americano", [500, 550]],
  ] as const) {
    const menu = basePubMenu(id, (await iePriceBundleRowsFor(id)).rows).filter((r) => r.name === product);
    expect(menu).toHaveLength(2);
    // This product-level rating predates measures. Neither price nor the basket key can be shared.
    expect(new Set(menu.map((item) => item.id)).size).toBe(1);
    expect(new Set(menu.map(drinkMenuKey)).size).toBe(2);
    const items = menuBasketItems(id, [], menu);
    expect(new Set(items.map((item) => item.id)).size).toBe(2);
    expect(items.map((item) => menuBasketSubtotalPence(items, { [item.id]: 1 })).sort()).toEqual(prices);
  }
});

it("keeps earlier scores at their own venues and prices only the new items", async () => {
  const older = irishPricesByVenue(batch("superseded"));
  const newRows = irishPricesByVenue(additions);
  const previous = new Set<string>();
  for (const [id, rows] of older) {
    const currentRows = (await iePriceBundleRowsFor(id)).rows;
    // The operator's Carlsberg Pilsner replaced the older menu identity, but
    // the associated GetPint report is still in the active bundle.
    const added = newRows.get(id) ?? [];
    const unchanged = currentRows.filter((r) => !added.some((item) =>
      item.sourceUrl === r.sourceUrl && item.observedAt === r.observedAt && item.drinkLabel === r.drinkLabel &&
      item.category === r.category && item.priceGbp === r.priceGbp && item.servingSize === r.servingSize));
    const earlier = basePubMenu(id, [...rows, ...unchanged]);
    const menu = basePubMenu(id, currentRows);
    const current = new Set(menu.map((r) => r.id));
    for (const ref of menu.flatMap((r) => r.previousRatings ?? [])) {
      if (!earlier.some((item) => item.id === ref.id)) continue;
      expect(current.has(ref.id)).toBe(false);
      expect(previous.has(ref.id)).toBe(false);
      previous.add(ref.id);
    }
  }
  expect(previous.has("drink-item-c254df4c730c282c")).toBe(true);
  expect(previous.has("drink-item-f65a010bdf93c0eb")).toBe(true);
  expect(previous.size).toBe(204);
});

it("shows all selected menu prices without losing a printed whiskey measure or a visit condition", async () => {
  const id = "venue-ie-w279140841";
  const { rows } = await iePriceBundleRowsFor(id);
  const options = menuBasketItems(id, [], basePubMenu(id, rows));
  expect(options.filter((i) => i.serving === "33.5ml")).toHaveLength(132);
  expect(venueMenuNote("venue-ie-n298721803")).toContain("10.30am");
  expect(venueMenuNote("venue-ie-w250345931")).toContain("12.5%");
});
