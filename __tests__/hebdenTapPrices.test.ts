import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

const id = "venue-uk-n7178141759";
const source = "https://www.vocationbrewery.com/pages/todays-tap-list";

it("shows ten Hebden Bridge taps with four distinct pours each", async () => {
  const { rows } = await ukPriceBundleRowsFor(id);
  const taps = rows.filter((row) => row.sourceUrl === source && row.venueId === id);
  expect(taps).toHaveLength(40);
  const list = basePubMenu(id, taps);
  expect(list).toHaveLength(40);
  expect(new Set(menuBasketItems(id, [], list).map((item) => item.id)).size).toBe(40);
  const names = new Set(taps.map((item) => item.drinkLabel));
  expect(names.size).toBe(10);
  for (const name of names) {
    const prices = taps.filter((item) => item.drinkLabel === name);
    expect(prices.map((item) => item.servingSize).sort()).toEqual(["1/3 pint", "2/3 pint", "Half pint", "Pint"]);
    expect(prices.some((item) => item.assumedPint)).toBe(false);
  }
  expect(list.filter((v) => v.name.startsWith("Vocation Heart & Soul") && v.servingSize === "Pint")
    .map((v) => v.priceGbp).sort()).toEqual([4.9, 6.25]);
  expect(taps.filter((row) => currentBaseListedPint([row]))).toHaveLength(7);
  expect(currentBaseListedPint(rows)).toMatchObject({ priceGbp: 4.7, servingSize: "Pint" });
  expect(list).toContainEqual(expect.objectContaining({ name: "Vocation Crush Hour", priceGbp: 6.15, servingSize: "Pint" }));
  expect(list.some((v) => v.priceGbp === 4 && v.servingSize === "Pint")).toBe(false);
});

it("shows the £4 Crush Hour pint only during the confirmed Thursday window", () => {
  const venue = publishedOffers.find((pub) => pub.venueId === id);
  expect(venue?.source).toBe(source);
  const at = (time: string, date = "2027-01-07") => slotsForVisit(venue!, date, time, Date.parse("2026-12-31T19:35:00Z"));
  expect(at("16:59")).toEqual([]);
  expect(at("17:00")).toMatchObject([{ title: "A pint of Vocation Crush Hour for £4", pintDeal: true }]);
  expect(at("18:59")).toHaveLength(1);
  expect(at("19:00")).toEqual([]);
  expect(at("18:00", "2027-01-08")).toEqual([]);
  expect(at("18:00", "2026-12-31")).toEqual([]);
});
