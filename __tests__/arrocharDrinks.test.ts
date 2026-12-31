import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

const pub = "venue-uk-n772646967";
const source = "https://www.thevillageinnarrochar.co.uk/app/uploads/2026/08/Village-Inn-";

it("keeps one Talisker Skye and the separate 10 Year at the Village Inn, Arrochar", async () => {
  const { rows } = await ukPriceBundleRowsFor(pub);
  const printed = rows.filter(row => row.sourceUrl?.startsWith(source));
  expect(printed).toHaveLength(106);
  expect(printed.filter(row => row.drinkLabel === "Jura Bourbon Cask"))
    .toMatchObject([{ priceGbp: 5.2, category: "whisky", drinkSubtype: "whisky-single-malt" }]);
  const menu = basePubMenu(pub, printed);
  expect(new Set(menuBasketItems(pub, [], menu).map(item => item.id)).size).toBe(106);
  const spirits = menu.filter(item => item.servingSize === "Not stated");
  expect(spirits).toHaveLength(54);
  expect(spirits.filter(item => item.name === "Talisker Skye")).toMatchObject([{ priceGbp: 7 }]);
  expect(spirits.filter(item => item.name === "Talisker 10 Year")).toMatchObject([{ priceGbp: 4.8 }]);
  const wines = menu.filter(item => item.category === "wine");
  expect(wines).toHaveLength(43);
  expect(wines.filter(item => item.name === "Prosecco")).toEqual(expect.arrayContaining([
    expect.objectContaining({ servingSize: "20cl", priceGbp: 9.95 }),
    expect.objectContaining({ servingSize: "Bottle", priceGbp: 30 }),
  ]));
});

it("takes the cheapest printed Arrochar pint and shows the updated Guinness once", async () => {
  const { rows } = await ukPriceBundleRowsFor(pub);
  const pints = rows.filter(item => item.sourceUrl?.startsWith(source) && item.servingSize === "Pint");
  expect(pints).toHaveLength(9);
  expect(pints.every(item => !item.assumedPint)).toBe(true);
  expect(currentBaseListedPint(pints)).toMatchObject({ priceGbp: 4.95, servingSize: "Pint" });
  expect(basePubMenu(pub, rows).filter(item => item.name === "Guinness" && item.servingSize === "Pint"))
    .toMatchObject([{ priceGbp: 6, provenance: { sourceUrl: source + "DRINKS-menu.pdf" } }]);
});
