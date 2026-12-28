import { expect, it } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { offerPacks } from "@/lib/publishedOfferPacks";

const titles = (id: string) => untimedBranchOffers(id)?.deals.map(deal => deal.title);

it("uses each Slug & Lettuce menu band without duplicating the previous Newcastle branch", () => {
  expect(titles("venue-uk-n4699417875")).toEqual(["Three shots for £10", "Three bombs for £11"]);
  expect(titles("venue-uk-w183474167")).toEqual(["Three shots for £11", "Three bombs for £12"]);
  expect(titles("venue-uk-n1455197867")).toEqual(["Three shots for £11", "Three bombs for £12"]);
  expect(untimedBranchOffers("venue-uk-w1126354155")).toBeUndefined();
});

it("keeps two Birmingham clubs separate, with their own menu dates and no timed windows", () => {
  const id = "venue-uk-w32005713";
  const record = offerPacks().find(pack => pack[id])?.[id];
  expect(record?.pub).toBeUndefined();
  expect(record?.branch?.source).toBe("https://www.popworldparty.co.uk/clubs/birmingham");
  expect(record?.branch?.checkedAt).toBe("2026-12-27T06:40:33.735Z");
  expect(titles(id)).toEqual(["Two shots for £6", "Four shooters for £13", "Two bombs for £6.50"]);
  expect(record?.branch?.deals[0]?.terms).toContain("13 January 2025");
  const rosies = untimedBranchOffers("venue-uk-n5562950662");
  expect(rosies?.deals[1]?.title).toBe("12-shot tower for £27");
  expect(rosies?.deals[1]?.terms).toContain("Subject to availability");
});

it("distinguishes shot-tails from shots and excludes suspended festive menus", () => {
  expect(titles("venue-uk-n14346321735")).toEqual([
    "Two shot-tails for £6", "Six shot-tails for £15", "Twelve shot-tails for £24",
    "Two shots or bombs for £7", "Six shots or bombs for £15",
  ]);
  expect(untimedBranchOffers("venue-uk-n1644349435")).toBeUndefined();
  expect(untimedBranchOffers("venue-uk-n376042756")).toBeUndefined();
  expect(titles("venue-uk-n259248888")).toEqual(["Two shots or bombs for £8.50"]);
  expect(untimedBranchOffers("venue-uk-n9306966309")).toBeUndefined();
});
