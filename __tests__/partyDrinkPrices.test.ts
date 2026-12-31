import { expect, it } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { offerPacks } from "@/lib/publishedOfferPacks";
import { publishedOffers } from "@/lib/publishedOffers";

it("keeps all Oyster Shed sample pre-orders separate from regular drinks and timed offers", () => {
  const id = "venue-fsp3yu";
  const branch = untimedBranchOffers(id)!;
  expect(branch?.deals).toHaveLength(9);
  expect(branch.source).toMatch(/oystershed\.co\.uk\/.*Pre-Order-Drinks-2026-2\.pdf$/);
  expect(branch.deals.every(({ title }) => title.includes("Sample pre-order"))).toBe(true);
  const check = (group: string, unit: string, ...prices: string[]) => {
    const card = branch.deals.find(({ title }) => title === "Sample pre-order · " + group);
    expect(card?.terms).toContain(unit);
    expect(card?.terms.match(/£\d+\.\d{2}/g)).toHaveLength(prices.length);
    for (const price of prices) expect(card?.terms).toContain(price);
  };
  check("beer buckets", "25 bottles or cans", "Corona £150.00", "Peroni £151.25", "Asahi £151.25", "Jubel £170.00");
  check("craft ale and cider buckets", "25 bottles or cans",
    "Beavertown mixed ales £168.75", "Aspalls Cyder £180.00", "mixed Rekorderlig cider £182.50");
  check("individual bottles", "per bottle", "Daura Damm GF £6.00", "Peroni 0.0 alcohol-free £5.30");
  check("arrival drinks per person", "per guest",
    "Prosecco £7.70", "Monkey 47 gin and tonic £10.70", "Hugo Spritz £13.00", "Aperol Spritz £14.00");
  check("six cocktails per tree", "whole tree", "Hugo Spritz £78.00", "Aperol Spritz £84.00", "Espresso Martini £87.00");
  check("vodka and gin bottles", "Mixers included",
    "Grey Goose vodka £219.80", "Monkey 47 gin £236.60", "Malfy Blood Orange or Grapefruit gin £211.40");
  check("other spirit bottles", "Mixers included",
    "Havana Club 7 Year Old rum £207.20", "Jack Daniel’s £201.60", "Jägermeister £213.40", "Patrón Silver tequila £228.20");
  check("soft drinks", "750ml", "Red Bull Sugar Free £4.40",
    "Coca Cola Classic 330ml £3.95", "Diet Coke 330ml £3.85", "Kingsdown still or sparkling water 750ml £5.65");
  check("five servings of juice", "per jug", "£17.00 per jug");
  expect(publishedOffers.some((offer) => offer.venueId === id)).toBe(false);
  expect(untimedBranchOffers("venue-uk-n1769294100")).toBeUndefined();
  expect(offerPacks().find((pack) => pack[id])?.[id]?.branch).toEqual(branch);
});

it("keeps the Potters Bar pairs and gin upgrade with their own terms", () => {
  const branch = untimedBranchOffers("venue-m5nemu")!;
  expect(branch?.deals.map((deal) => deal.title)).toEqual([
    "Two cocktails for £12",
    "Two alcohol-free cocktails for £10",
    "Two coolers for £10",
    "Double your gin for £2.25 extra",
  ]);
  expect(branch.deals[0]?.terms).toContain("All cocktails qualify, all day, every day.");
  expect(branch.deals[1]?.terms).toContain("All non-alcoholic cocktails qualify, all day, every day.");
  expect(branch.deals[1]?.terms).toContain("Hugo Spritz Zero and Aperol Spritz Zero");
  expect(branch.deals[2]?.terms).toContain("Cherry Cooler");
  expect(branch.deals[2]?.terms).toContain("Check the times");
  expect(branch.deals[3]?.terms).toContain("all gins");
  expect(branch.deals[3]?.terms).toContain("original drink price");
  expect(offerPacks().find((pack) => pack["venue-m5nemu"])?.["venue-m5nemu"]?.branch).toEqual(branch);
});

it("keeps the Catford pair price separate from timed pint offers", () => {
  const id = "venue-fo6wxd";
  const branch = untimedBranchOffers(id)!;
  expect(branch?.deals).toContainEqual(expect.objectContaining({
    title: "Two cocktails for £15", terms: expect.stringContaining("mix and match"),
  }));
  const timed = publishedOffers.filter((offer) => offer.venueId === id);
  expect(timed.some((offer) => offer.windows.some((window) => window.pintDeal))).toBe(true);
  expect(JSON.stringify(timed)).not.toContain("Two cocktails for £15");
  expect(offerPacks().find((pack) => pack[id])?.[id]).toEqual({ pub: timed[0], branch });
});
