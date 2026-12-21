import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T11:10Z");
function pub(id: string) {
  const matches = publishedOffers.filter(p => p.venueId === "venue-uk-" + id);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

it("distinguishes both Sheffield wine offers at the same time", () => {
  const venue = pub("w101274656");
  const saturday = "2026-12-19";
  const offers = slotsForVisit(venue, saturday, "17:00", now);
  expect(offers).toHaveLength(2);
  expect(new Set(offers.map(offerSlotKey)).size).toBe(2);
  expect(offers.some(x => x.terms.includes("two large glasses"))).toBe(true);
  expect(offers.some(x => x.title.includes("£15"))).toBe(true);
  expect(slotsForVisit(venue, saturday, "20:00", now)).toEqual([]);
  expect(offerSlots(venue, "2026-12-20", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-20", now)[0]?.title).toContain("£8.90");
  expect(dayDealsForVisit(venue, "2026-12-25", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-22", now)).toEqual([]);
});

it.each(["w491584348", "w348370529"])("keeps the selected-pint terms at %s", id => {
  const venue = pub(id);
  const deals = slotsForVisit(venue, "2027-01-04", "16:00", now);
  expect(deals).toHaveLength(1);
  expect(deals[0]?.terms).toContain("175ml");
  expect(deals[0]?.terms).toContain("ID");
  expect(slotsForVisit(venue, "2027-01-04", "19:00", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-08", now)).toEqual([]);
});

it("stops Little Easton offers when the inn closes on 2 January", () => {
  const venue = pub("w285821662");
  expect(offerSlots(venue, "2026-12-30", now)[0]?.title).toContain("£5 off");
  expect(offerSlots(venue, "2027-01-06", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-08", now)).toEqual([]);
});

it("keeps the meal condition and excludes holiday kitchen closures", () => {
  const george = pub("n692183465");
  expect(dayDealsForVisit(george, "2026-12-28", now)).toEqual([]);
  expect(dayDealsForVisit(george, "2027-01-04", now)[0]?.title).toContain("Burger");
  const globe = pub("w1311312220");
  expect(dayDealsForVisit(globe, "2026-12-31", now)).toEqual([]);
  expect(dayDealsForVisit(globe, "2027-01-07", now)[0]?.terms).toContain("any pie");
});
