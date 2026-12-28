import { expect, it } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { offerPacks } from "@/lib/publishedOfferPacks";

const pub = (id: string) => publishedOffers.find(p => p.venueId === id)!;

it("keeps the Horns Tavern package totals and supplements on the branch with no invented hours", () => {
  const id = "venue-uk-w452834181";
  const offers = untimedBranchOffers(id)!;
  expect(offers?.deals).toHaveLength(4);
  expect(pub(id)).toBeUndefined();
  expect(offers.notice).toContain("days and times");
  const source = "https://www.craftunionpubs.com/pubs/horns-tavern-norwood/offers/";
  const byUrl = (pattern: string) => offers.deals.find(r => r.url === source + pattern)!;
  expect(byUrl("bottled-cider-offer").title).toBe("Two bottled ciders for £9");
  expect(byUrl("shots-offer").title).toBe("Two layered shots for £5 or three big brand shots for £7.50");
  expect(byUrl("shots-offer").terms).toContain("Baby Guinness");
  expect(byUrl("bombs-bundle").title).toBe("Two bombs for £7");
  expect(byUrl("double-up").title).toContain("£1.75 extra");
  expect(JSON.stringify(offers)).not.toContain("£1.50");
  expect(offerPacks().find(p => p[id])?.[id]?.branch).toEqual(offers);
});

it("keeps each new special's own date without redating a pub's earlier offers", () => {
  const set = untimedBranchOffers("venue-uk-w341220343")!;
  expect(set.checkedAt).toBe("2026-12-26T04:40:41.327Z");
  expect(set.deals.find(d => d.url?.endsWith("/double-up"))?.checkedAt).toMatch(/^2026-12-28T/);
  expect(set.deals.find(d => d.url?.endsWith("/shots-offer"))?.checkedAt).toBeUndefined();
});
