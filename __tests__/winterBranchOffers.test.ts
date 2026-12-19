import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T15:00:00Z");

function pub(id: string) {
  const results = publishedOffers.filter(row => row.venueId === id);
  expect(results).toHaveLength(1);
  return results[0]!;
}

it("ends the Blue Bell bitter offer at 7pm midweek and 8pm on Saturday", () => {
  const venue = pub("venue-uk-n11003047705");
  expect(slotsForVisit(venue, "2026-12-22", "16:59", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-22", "17:00", now)[0]?.title).toContain("£4");
  expect(slotsForVisit(venue, "2026-12-22", "19:00", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-19", "19:59", now)).toHaveLength(1);
  expect(slotsForVisit(venue, "2026-12-19", "20:00", now)).toEqual([]);
  expect(offerSlots(venue, "2026-12-25", now)).toEqual([]);
});

it("shows weekend cask prices and Shifnal bundles without making up service hours", () => {
  const bear = pub("venue-uk-w525153928");
  expect(dayDealsForVisit(bear, "2026-12-20", now)[0]?.terms).toContain("£4 a pint or £2 a half");
  expect(dayDealsForVisit(bear, "2026-12-21", now)).toEqual([]);
  expect(offerSlots(bear, "2026-12-20", now)).toEqual([]);
  const bell = pub("venue-uk-n1472889698");
  expect(dayDealsForVisit(bell, "2026-12-21", now)).toHaveLength(3);
  expect(dayDealsForVisit(bell, "2026-12-20", now)).toHaveLength(2);
  expect(dayDealsForVisit(bell, "2026-12-24", now)).toEqual([]);
});

it("limits the New Year's Eve wine to the included two hours", () => {
  const venue = pub("venue-uk-w1213682898");
  expect(slotsForVisit(venue, "2026-12-31", "19:30", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-31", "20:00", now)[0]?.terms).toContain("£60 per person");
  expect(slotsForVisit(venue, "2026-12-31", "22:00", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-07", now)).toEqual([]);
});

it.each([
  ["venue-bri-9c4bsj", "£3.95", "bristol-harbourside"],
  ["venue-uk-w165349803", "£4.45", "central-newcastle"],
])("keeps the right price, source and holiday exclusions for %s", (id, price, slug) => {
  const venue = pub(id);
  expect(offerSlots(venue, "2026-12-22", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-22", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-04", now)[0]?.title).toContain(price);
  expect(slotsForVisit(venue, "2027-01-04", "15:59", now)[0]?.source).toContain(slug + "/offers/lunch-and-a-drink");
  expect(slotsForVisit(venue, "2027-01-04", "16:00", now)[0]?.terms).toContain("Pre-booking");
  expect(slotsForVisit(venue, "2027-01-04", "21:00", now)).toEqual([]);
});

it("keeps Shoreditch Monday specials separate from two-for-one hours", () => {
  const venue = pub("venue-uk-w163997057");
  expect(offerSlots(venue, "2027-01-04", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-04", now).map(row => row.title)).toContain("£5 margaritas");
  expect(slotsForVisit(venue, "2027-01-05", "17:59", now)).toEqual([]);
  expect(slotsForVisit(venue, "2027-01-05", "18:00", now)).toHaveLength(1);
  expect(slotsForVisit(venue, "2027-01-09", "17:59", now)).toHaveLength(1);
  expect(slotsForVisit(venue, "2027-01-09", "18:00", now)).toEqual([]);
});
