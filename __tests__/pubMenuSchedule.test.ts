import { expect, it } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { dayDealsForVisit, offerSlots } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-27T09:00:00Z");
const find = (id: string) => publishedOffers.find((row) => row.venueId === id)!;

it("keeps the second-pint condition in The Cuff's Tuesday headline", () => {
  const cuff = find("venue-uk-n11146687064");
  expect(dayDealsForVisit(cuff, "2027-01-05", now)).toMatchObject([{
    title: "Second matching pint for £2", terms: expect.stringContaining("selected pint"),
  }]);
  expect(dayDealsForVisit(cuff, "2027-01-06", now)).toEqual([]);
  expect(offerSlots(cuff, "2027-01-05", now)).toEqual([]);
});

it("separates Electrik Bar's Sunday pint from the weekday and Saturday happy hour", () => {
  const bar = find("venue-mcr-thdvxb");
  const lager = "House lager £4 a pint or £14.50 a pitcher";
  expect(offerSlots(bar, "2027-01-03", now)).toEqual([]);
  expect(dayDealsForVisit(bar, "2027-01-03", now).map((deal) => deal.title)).toContain(lager);
  expect(dayDealsForVisit(bar, "2027-01-04", now)).toEqual([]);
  expect(offerSlots(bar, "2027-01-04", now)).toContainEqual(expect.objectContaining({
    title: lager, start: "16:00", end: "19:30",
  }));
  expect(offerSlots(bar, "2027-01-04", Date.parse("2027-01-04T19:30Z"))).toEqual([]);
});

it("uses the Castle ticket price only for New Year's Eve and keeps the ordinary Thursday deal", () => {
  const castle = find("venue-uk-n206127220");
  const titles = (date: string) => dayDealsForVisit(castle, date, now).map((deal) => deal.title);
  expect(titles("2026-12-31")).toEqual(["New Year’s Eve party with fizz for £10"]);
  expect(offerSlots(castle, "2026-12-31", now)).toEqual([]);
  expect(titles("2027-01-07")).toEqual(["Free pint with any burger"]);
});

it("honours the December menu end and cocktail exclusions at the individual pub", () => {
  const steam = find("venue-uk-w120680941");
  expect(dayDealsForVisit(steam, "2026-12-29", now)).toMatchObject([{ title: "Pie and a drink for £15" }]);
  expect(dayDealsForVisit(steam, "2027-01-05", now)).toEqual([]);
  const lady = find("venue-uk-w216534853");
  const titles = (date: string) => dayDealsForVisit(lady, date, now).map((row) => row.title);
  expect(titles("2026-12-29")).toEqual(["Two alcohol-free cocktails for £8"]);
  expect(titles("2027-01-05")).toContain("Two cocktails for £16");
});

it("retains The Victoria's pack total without claiming a service time", () => {
  const branch = untimedBranchOffers("venue-uk-w972617699");
  expect(branch?.deals).toHaveLength(5);
  expect(branch?.deals).toContainEqual(expect.objectContaining({
    title: "Three Jägerbombs for £12", terms: expect.stringContaining("sugar-free"),
  }));
});
