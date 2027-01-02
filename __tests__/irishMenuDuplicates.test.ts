import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { pintsOutsideMenu } from "@/app/pubs/[id]/DrinkPricesSection";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { irishPricesByVenue } from "@/lib/iePriceRow";
import { menuBasketItems } from "@/lib/menuBasket";
import { venueMenuNote } from "@/lib/menuTerms";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";

const clifden = "venue-ie-n1809978651";
const dublin = "venue-ie-n10601110758";

it("links the old scores only to their reviewed venue, source, day, drink, price and serving", () => {
  const source = ["2026-12-25", "2026-12-25-friend"].flatMap(day =>
    readFileSync("data/ie_prices/batches/" + day + ".jsonl", "utf8").trim().split("\n")
      .map((line): Record<string, unknown> => JSON.parse(line)));
  function refs(entry: Record<string, unknown>) {
    const id = String(entry.venueId);
    return irishPricesByVenue([entry]).get(id)?.[0]?.pintRatingCopies ?? [];
  }
  const reviewed = source.filter(row => row.venueId === clifden || row.venueId === dublin)
    .filter(row => refs(row).length);
  expect(reviewed).toHaveLength(18);
  for (const row of reviewed) {
    for (const change of [
      { venueId: "venue-ie-n99" }, { sourceUrl: "https://example.com/menu" },
      { host: "other.example" }, { observedAt: "2026-12-24" }, { drinkLabel: "Another drink" },
      { priceEur: Number(row.priceEur) + 0.5 }, { servingSize: "330ml" }, { category: "wine" },
    ]) expect(refs({ ...row, ...change })).toEqual([]);
  }
});

it("lists one €15 dessert cocktail for lunch and dinner and retains the two former whisky references", async () => {
  const { rows } = await iePriceBundleRowsFor(dublin);
  const menu = basePubMenu(dublin, rows);
  const matches = menu.filter(item => item.name.startsWith("Biscoff"));
  expect(matches).toHaveLength(1);
  expect(matches[0]).toMatchObject({ name: "Biscoff & Barrell", priceGbp: 15, category: "cocktail" });
  expect(matches[0]?.previousRatings).toEqual(expect.arrayContaining([
    { id: "drink-da3xrn", name: "Biscoff & Barrell" },
    { id: "drink-tajy34", name: "Biscoff and Barrell" },
  ]));
  expect(matches[0]?.previousRatings).toHaveLength(2);
  expect(menuBasketItems(dublin, [], menu).filter(item => item.name.includes("Biscoff"))).toHaveLength(1);
  expect(namedBundleMenuUpdates(rows).some(row => row.drinkName.startsWith("Biscoff"))).toBe(false);
  expect(venueMenuNote(dublin)).toMatch(/lunch and dinner/i);
  expect(venueMenuNote(dublin)).toContain("12.5%");
  expect(venueMenuNote(dublin)).toMatch(/11[.:]30am.*noon.*2[.:]45pm/i);
  expect(venueMenuNote(dublin)).toMatch(/bank holidays.*4pm.*9pm.*5pm.*9pm.*bank holiday Mondays/i);
});

it("shows each of the six pints once when its separate report uses the plain name", async () => {
  const { rows } = await iePriceBundleRowsFor(clifden);
  const receipt = { observedOn: "2026-12-25", publisher: null };
  const regular = [
    { name: "Asahi", price: 8.2, receipt }, { name: "Carlsberg", price: 6.6, receipt },
    { name: "Galway Hooker", price: 7.5, receipt }, { name: "Guinness", price: 6.5, receipt },
    { name: "Peroni", price: 7.9, receipt }, { name: "Smithwick's", price: 6.5, receipt },
  ];
  const other = [
    { name: "Guinness 0.0", price: 6.5, receipt }, { name: "Asahi", price: 8, receipt },
    { name: "Asahi Super Dry", price: 8.2, receipt },
  ];
  const earlier = readFileSync("data/ie_prices/superseded/2026-12-25-clifden-and-dublin.jsonl", "utf8")
    .trim().split("\n").map(line => JSON.parse(line));
  const old = irishPricesByVenue(earlier).get(clifden)!;
  expect(pintsOutsideMenu(old, regular)).toEqual([]);
  expect(pintsOutsideMenu(rows, [...regular, ...other])).toEqual(other);
  const changedPrice = (observedOn: string) => regular.map(pint => ({
    ...pint, price: Number((pint.price + 0.3).toFixed(2)), receipt: { ...receipt, observedOn },
  }));
  for (const day of ["2026-12-24", "2026-12-25", "2026-12-26"]) {
    const reports = changedPrice(day);
    expect(pintsOutsideMenu(rows, reports)).toEqual(pintsOutsideMenu(old, reports));
    expect(pintsOutsideMenu(rows, reports)).toEqual(day === "2026-12-24" ? [] : reports);
  }
  const printed = regular.map(pint => ({ ...pint, name: pint.name.replace("'", "") + "(Pint)" }));
  expect(pintsOutsideMenu(rows, printed)).toEqual([]);
  expect(pintsOutsideMenu(rows.filter(row => row.servingSize !== "pint"), regular)).toEqual(regular);
  expect(pintsOutsideMenu(rows.map(row => ({ ...row, venueId: "venue-ie-n99" })), regular)).toEqual(regular);
});

it("keeps the Clifden servings distinct and lists each serving once", async () => {
  const { rows } = await iePriceBundleRowsFor(clifden);
  const menu = basePubMenu(clifden, rows);
  expect(menu.filter(item => item.name.startsWith("Guinness 0.0"))).toHaveLength(2);
  expect(menu).toHaveLength(137);
  expect(rows).toHaveLength(140);
  for (const [name, size, price, id] of [
    ["Guinness 0.0", "pint", 6.5, "drink-1pi8adb"],
    ["Guinness 0.0", "half-pint", 4.4, "drink-17wdxnm"],
    ["Peroni 0.0", "bottle", 6.4, "drink-1gwn33d"],
    ["Heineken 0.0", "bottle", 6, "drink-1m9bqtf"],
    ["Guinness", "half-pint", 4.5, "drink-item-2478e4841be701e4"],
    ["Birra Moretti", "bottle", 6.4, "drink-item-c20dc3ea4d7a93ca"],
  ] as const) {
    const linked = menu.filter(item => item.previousRatings?.some(old => old.id === id));
    expect(linked).toHaveLength(1);
    expect(linked[0]).toMatchObject({ name, servingSize: size, priceGbp: price });
  }
  const basket = menuBasketItems(clifden, [], menu);
  expect(basket).toHaveLength(menu.length);
  expect(new Set(basket.map(item => item.id)).size).toBe(basket.length);
  expect(basket.filter(item => item.name.startsWith("Guinness 0.0")).map(item => item.unitPence).sort()).toEqual([440, 650]);
  expect(menu.filter(item => item.name === "Heineken" && item.priceGbp === 6.3)).toHaveLength(1);
  expect(menu.some(item => item.name === "Peroni Gluten Free" && item.priceGbp === 6.2)).toBe(true);
  expect(currentBaseListedPint(rows)).toMatchObject({ priceGbp: 6.5, observedAt: "2026-12-25T14:49:09.096Z" });
});

it("keeps a reference to every archived choice without putting its second price back in the menu", async () => {
  const path = "data/ie_prices/superseded/2026-12-25-clifden-and-dublin.jsonl";
  const old = readFileSync(path, "utf8").trim().split("\n").map(line => JSON.parse(line));
  expect(old).toHaveLength(20);
  for (const [id, records] of irishPricesByVenue(old)) {
    const { rows } = await iePriceBundleRowsFor(id);
    const menu = basePubMenu(id, rows);
    for (const row of records) {
      const previous = basePubMenu(id, [row]);
      expect(previous).toHaveLength(1);
      const oldId = previous[0]!.id;
      const keepers = menu.filter(item => item.id === oldId || item.previousRatings?.some(ref => ref.id === oldId));
      expect(keepers, row.drinkLabel).toHaveLength(1);
      expect(keepers[0]?.priceGbp).toBe(row.priceGbp);
      if (row.servingSize) expect(keepers[0]?.servingSize).toBe(row.servingSize);
    }
  }
});
