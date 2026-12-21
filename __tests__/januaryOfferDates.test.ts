import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T15:00:00Z");

function pub(id: string) {
  const results = publishedOffers.filter(row => row.venueId === id);
  expect(results).toHaveLength(1);
  return results[0]!;
}

it("distinguishes the cask discount from Fizz Friday and ends both on the minute", () => {
  const gate = pub("venue-uk-w567433133");
  expect(slotsForVisit(gate, "2026-12-21", "15:59", now)).toEqual([]);
  expect(slotsForVisit(gate, "2026-12-21", "16:00", now)[0]?.title).toContain("50p off");
  expect(slotsForVisit(gate, "2026-12-21", "19:00", now)).toEqual([]);
  expect(slotsForVisit(gate, "2027-01-08", "17:00", now)[0]?.title).toContain("£20");
  expect(slotsForVisit(gate, "2027-01-08", "21:00", now)).toEqual([]);
  expect(offerSlots(gate, "2026-12-25", now)).toEqual([]);
});

it("restarts Saturday happy hour in January and respects holiday closures for Thursday cocktails", () => {
  const spring = pub("venue-cam-6s79sd");
  expect(offerSlots(spring, "2026-12-19", now)).toEqual([]);
  expect(offerSlots(spring, "2026-12-24", now)).toEqual([]);
  expect(slotsForVisit(spring, "2027-01-02", "18:00", now)[0]?.title).toContain("Half-price draught");
  expect(slotsForVisit(spring, "2027-01-02", "19:00", now)).toEqual([]);
  expect(slotsForVisit(spring, "2027-01-07", "19:59", now)[0]?.title).toContain("Two-for-one cocktails");
});

it("keeps the Pews loyalty discount separate from its night offers and skips December", () => {
  const venue = pub("venue-uk-n253848719");
  expect(offerSlots(venue, "2026-12-21", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-21", now)).toEqual([]);
  const slot = slotsForVisit(venue, "2027-01-06", "18:59", now)[0];
  expect(slot?.title).toContain("loyalty card");
  expect(slot?.terms).toContain("five people");
  expect(slotsForVisit(venue, "2027-01-06", "19:00", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-06", now)[0]?.title).toContain("£5 Pravha pints");
});

it("does not imply all-day service or a calendar slot when only a day or cut-off is printed", () => {
  const swan = pub("venue-uk-w631388196");
  expect(offerSlots(swan, "2027-01-07", now)).toEqual([]);
  expect(dayDealsForVisit(swan, "2027-01-07", now)[0]?.terms).toContain("starts at 5pm");
  const spaniel = pub("venue-uk-n11009910505");
  const day = "2026-12-21";
  expect(offerSlots(spaniel, day, now)).toEqual([]);
  expect(dayDealsForVisit(spaniel, day, Date.parse(day + "T18:59Z"))).toHaveLength(1);
  expect(dayDealsForVisit(spaniel, day, Date.parse(day + "T19:00Z"))).toHaveLength(0);
});

it("limits the UCL student offer to eligible days after reopening", () => {
  const students = pub("venue-uk-n7908687362");
  expect(dayDealsForVisit(students, "2027-01-08", now)).toEqual([]);
  expect(dayDealsForVisit(students, "2027-01-11", now)[0]?.terms).toContain("Students only");
  expect(dayDealsForVisit(students, "2027-01-13", now)).toEqual([]);
  expect(dayDealsForVisit(students, "2027-01-16", now)).toEqual([]);
});

it("keeps January specials within the menu dates and the separate thirty-day check", () => {
  const venue = pub("venue-uk-w292051350");
  expect(dayDealsForVisit(venue, "2026-12-22", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-01", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-02", now)).toHaveLength(2);
  expect(dayDealsForVisit(venue, "2027-01-19", now)).toEqual([]);
  const refreshed = { ...venue, checkedAt: "2027-01-16T12:00:00Z" };
  const then = Date.parse("2027-01-19T12:00Z");
  expect(dayDealsForVisit(refreshed, "2027-01-31", then)).toHaveLength(2);
  expect(dayDealsForVisit(refreshed, "2027-02-01", then)).toEqual([]);
});
