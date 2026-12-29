import { expect, it } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { dayDealsForVisit, slotsForVisit } from "@/lib/operatorOffers";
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

it("keeps Drayton's Monday cask price out of its timed two-pint deal", () => {
  const cockInn = pub("venue-uk-w323856602");
  expect(cockInn?.address).toEqual(expect.stringContaining("NR8 6AE"));
  const now = Date.parse("2027-01-04T15:00:00Z");
  const monday = "2027-01-04";
  expect(dayDealsForVisit(cockInn, monday, now)).toMatchObject([{
    title: expect.stringContaining("cask ale for £2.80"), terms: expect.stringMatching(/pint assumed/i),
  }]);
  expect(dayDealsForVisit(cockInn, "2027-01-05", now)).toEqual([]);
  const slots = slotsForVisit(cockInn, monday, "16:00", now);
  expect(slots).toMatchObject([{
    title: expect.stringContaining("two pints for £8"), terms: expect.stringContaining("Cruzcampo or Estrella Damm"),
  }]);
  expect(slots[0]!.terms).not.toContain("£2.80");
  expect(slotsForVisit(cockInn, monday, "19:00", now)).toEqual([]);
});

it("keeps the Coach and Horses double upgrade separate from the pint price", () => {
  const coach = pub("venue-uk-n1487054189");
  expect(coach?.address).toEqual(expect.stringContaining("PE21 6SY"));
  const now = Date.parse("2027-01-04T16:45:00Z");
  expect(slotsForVisit(coach, "2027-01-04", "17:00", now)).toMatchObject([{
    title: expect.stringContaining("pints £4.20"), terms: expect.stringContaining("£1.20 extra"),
  }]);
});

it("uses the Norwich cocktail pair total without advertising the calculated share as a single drink", () => {
  const townHouse = pub("venue-uk-n1824086018");
  expect(townHouse?.address).toEqual(expect.stringContaining("NR7 0EF"));
  const now = Date.parse("2027-01-04T15:00:00Z");
  const offers = dayDealsForVisit(townHouse, "2027-01-04", now);
  expect(offers).toMatchObject([{ title: expect.stringMatching(/two cocktails for £14/i) }]);
  expect(offers[0]!.title + offers[0]!.terms).not.toContain("£7");
  expect(slotsForVisit(townHouse, "2027-01-04", "18:00", now)).toEqual([]);
});
