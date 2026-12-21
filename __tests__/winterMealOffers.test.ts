import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T13:00:00Z");
function pub(id: string) {
  const matches = publishedOffers.filter((offer) => offer.venueId === "venue-uk-" + id);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

it("keeps the all-day snack and both kitchen specials in Corsham at their own times", () => {
  const venue = pub("n603068976");
  expect(slotsForVisit(venue, "2026-12-21", "15:59", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-21", "16:00", now)[0]?.title).toContain("£9.50");
  expect(slotsForVisit(venue, "2026-12-21", "22:00", now)).toEqual([]);
  const lunch = slotsForVisit(venue, "2026-12-22", "13:30", now);
  expect(lunch).toHaveLength(2);
  expect(lunch.find(s => s.title.includes("£13"))?.terms).toContain("£4.50");
  expect(slotsForVisit(venue, "2026-12-22", "14:00", now)).toHaveLength(1);
  expect(slotsForVisit(venue, "2027-01-08", "12:30", now).find(s => s.title.includes("fish"))?.terms).toContain("hot or soft");
  expect(slotsForVisit(venue, "2027-01-09", "10:00", now)).toHaveLength(1);
  expect(slotsForVisit(venue, "2027-01-10", "22:00", now)).toEqual([]);
  expect(offerSlots(venue, "2026-12-25", now)).toEqual([]);
});

it("limits Winchester pie night to the Wednesday evening food service", () => {
  const venue = pub("n76758618");
  expect(slotsForVisit(venue, "2026-12-23", "13:00", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-23", "18:00", now)[0]?.terms).toContain("pie");
  expect(slotsForVisit(venue, "2026-12-23", "21:00", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-07", now)).toEqual([]);
});

it("keeps the Sheffield cask discount out of exact-time offers", () => {
  const venue = pub("w1216071436");
  expect(dayDealsForVisit(venue, "2026-12-20", now)[0]?.title).toContain("20%");
  expect(dayDealsForVisit(venue, "2026-12-21", now)).toEqual([]);
  expect(offerSlots(venue, "2026-12-20", now)).toEqual([]);
});

it("shows the Kendal card fee and stops when the club closes or the card year ends", () => {
  const venue = pub("w354301367");
  const sunday = slotsForVisit(venue, "2026-12-20", "15:00", now);
  expect(sunday[0]?.terms).toContain("£10");
  expect(sunday[0]?.terms).toContain("function room");
  expect(slotsForVisit(venue, "2026-12-20", "19:00", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-21", "19:00", now)).toHaveLength(1);
  expect(offerSlots(venue, "2026-12-22", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-02", now)).toEqual([]);
});

it("shows the Woodman package on New Year’s Eve only and never prices the toast alone", () => {
  const venue = pub("w673173603");
  for (const date of ["2026-12-24", "2026-12-30", "2027-01-01", "2027-01-07"]) {
    expect(dayDealsForVisit(venue, date, now)).toEqual([]);
  }
  const special = dayDealsForVisit(venue, "2026-12-31", now);
  expect(special).toHaveLength(1);
  expect(special[0]?.title).toContain("£90 per adult");
  expect(special[0]?.terms).toContain("midnight");
  expect(offerSlots(venue, "2026-12-31", now)).toEqual([]);
});

it("replaces regular deals on the specific date and honours the cutoff and the original check", () => {
  const venue = pub("w673173603");
  const date = "2026-12-31";
  const withWeekly = {
    ...venue,
    dayDeals: [{ days: [4], title: "Regular Thursday" }],
    dayExceptions: { [date]: [{ title: "Holiday only", until: "19:00" }] },
  };
  expect(dayDealsForVisit(withWeekly, date, Date.parse(venue.checkedAt) - 1)).toEqual([]);
  expect(dayDealsForVisit(withWeekly, date, Date.parse("2026-12-31T18:59Z")).map(x => x.title)).toEqual(["Holiday only"]);
  expect(dayDealsForVisit(withWeekly, date, Date.parse("2026-12-31T19:00Z"))).toEqual([]);
  expect(dayDealsForVisit({ ...withWeekly, exceptions: {}, dayExceptions: { [date]: [] } }, date, now)).toEqual([]);
  expect(dayDealsForVisit({ ...withWeekly, endDate: "2026-12-30" }, date, now)).toEqual([]);
});
