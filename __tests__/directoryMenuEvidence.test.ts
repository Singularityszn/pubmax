import { expect, it } from "vitest";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

const venueId = "venue-uk-w783408935";

it("distinguishes the £4 Baby Guinness shot at The Grand from Guinness Draught", async () => {
  const { drinkMenu, listedPrice } = await readHarvestOverlayPrices(venueId);
  expect(listedPrice?.priceGbp).toBe(6);
  const beer = drinkMenu?.filter(d => d.category === "beer" && /Guinness/.test(d.name));
  expect(beer?.some(d => d.priceGbp === 4)).toBe(false);
  expect(beer).toContainEqual(expect.objectContaining({ name: "Guinness", servingSize: "Pint", priceGbp: 6 }));
  expect(drinkMenu).toContainEqual(expect.objectContaining({ name: "Baby Guinness", category: "shot", priceGbp: 4 }));
});

it("keeps espresso, the Martini, the shot and Red Bull in their printed categories", async () => {
  const { drinkMenu } = await readHarvestOverlayPrices(venueId);
  for (const [name, category, priceGbp] of [
    ["Espresso", "coffee", 3], ["Espresso Martini", "cocktail", 10],
    ["Tequila Rose", "shot", 4], ["Red Bull", "soft-drink", 3],
  ]) {
    const named = drinkMenu?.filter(d => d.name === name);
    expect(named).toHaveLength(1);
    expect(named?.[0]).toMatchObject({ category, priceGbp });
  }
});

it("does not bill the unpriced 175ml request as the printed 250ml wine", async () => {
  const { rows } = await ukPriceBundleRowsFor(venueId);
  const glasses = rows.filter(r => r.drinkLabel === "Ancora Pinot Grigio" && r.priceGbp === 9);
  expect(glasses.map(r => r.servingSize)).toEqual(["250ml"]);
});

it.each([
  ["venue-uk-w1095776865", 3.5],
  ["venue-uk-n3559681396", 3],
] as const)("does not turn coffee at %s into a cheap cocktail", async (id, priceGbp) => {
  const { drinkMenu } = await readHarvestOverlayPrices(id);
  expect(drinkMenu).not.toContainEqual(expect.objectContaining({ name: "Espresso Martini", priceGbp }));
  expect(drinkMenu).toContainEqual(expect.objectContaining({ name: "Espresso", category: "coffee", priceGbp }));
});

it("keeps Cloud 23's 330ml beers and 500ml cider out of the pint results", async () => {
  const { rows } = await ukPriceBundleRowsFor("venue-uk-n324696522");
  expect(rows.filter(row => row.publisher === "WhoozGot" && row.servingSize === "Pint")).toEqual([]);
  expect(rows.some(row => row.publisher === "WhoozGot")).toBe(true);
});

it("keeps both printed sizes of Nosecco on The Grand’s non-alcoholic menu", async () => {
  const { drinkMenu } = await readHarvestOverlayPrices(venueId);
  const prices = drinkMenu?.filter(d => d.name === "Nosecco" && d.category === "alcohol-free");
  expect(prices).toHaveLength(2);
  expect(prices).toContainEqual(expect.objectContaining({ servingSize: "Glass", priceGbp: 5 }));
  expect(prices).toContainEqual(expect.objectContaining({ servingSize: "Bottle", priceGbp: 18 }));
});
