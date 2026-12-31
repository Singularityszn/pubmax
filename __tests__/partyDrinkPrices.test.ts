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
  const terms = branch.deals.map((deal) => deal.terms).join(" ");
  expect(terms.match(/£\d+\.\d{2}/g)).toHaveLength(28);
  expect(terms).toContain("25 bottles or cans");
  expect(terms).toContain("£5.30 per bottle");
  expect(terms).toContain("£14.00 per guest");
  expect(terms).toContain("£87.00 for the whole tree");
  expect(terms).toContain("£17.00 per jug");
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
  expect(branch.deals[1]?.terms).toContain("Hugo Spritz Zero");
  expect(branch.deals[2]?.terms).toContain("Check the times");
  expect(branch.deals[3]?.terms).toContain("original drink price");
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
  expect(offerPacks().find((pack) => pack[id])?.[id]?.branch).toEqual(branch);
});
