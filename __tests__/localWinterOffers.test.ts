import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, offerSlotKey, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-27T07:00:00Z");
function schedule(id: string) {
  const list = publishedOffers.filter((row) => row.venueId === id);
  expect(list, id).toHaveLength(1);
  return list[0]!;
}

it("uses the current Norwich pair and keeps the Needham pint inside the meal", () => {
  const wildman = schedule("venue-uk-w160941197");
  const friday = schedule("venue-uk-w984808982");
  expect(slotsForVisit(wildman, "2026-12-29", "16:00", now)).toMatchObject([{ title: "Two cocktails or double gins for £14" }]);
  expect(slotsForVisit(wildman, "2026-12-29", "20:00", now)).toEqual([]);
  expect(offerSlots(friday, "2027-01-08", now)).toMatchObject([{ start: "17:30", end: "19:00" }]);
  expect(friday.terms).toContain("main course");
  expect(friday.terms).toContain("pint");
  expect(friday.windows.some((slot) => slot.pintDeal)).toBe(false);
});

it("shows advance booking and does not extend Christmas prices past 9 January", () => {
  const guinea = schedule("venue-uk-w115609052");
  const terms = dayDealsForVisit(guinea, "2027-01-09", now);
  expect(terms.map((deal) => deal.title)).toEqual([
    "Mulled wine for £5.95", "Winter Pimms for £7.95", "Two courses for £35.95", "Three courses for £42.95",
  ]);
  for (const row of terms) {
    expect(row.terms).toContain("£10");
    expect(row.terms).toMatch(/week/);
  }
  expect(dayDealsForVisit(guinea, "2027-01-10", now)).toEqual([]);
  expect(offerSlots(guinea, "2027-01-09", now)).toEqual([]);
  const windmill = schedule("venue-uk-w400666379");
  expect(dayDealsForVisit(windmill, "2027-01-03", now)).toMatchObject([{ title: "Glass of Champagne for £11.50" }]);
  expect(offerSlots(windmill, "2027-01-03", now)).toEqual([]);
});

it("keeps the Halifax concert exception and honours Saturday opening time in Nottingham", () => {
  const hourglass = schedule("venue-uk-n9837391906");
  expect(hourglass.terms).toMatch(/Piece Hall/);
  expect(offerSlots(hourglass, "2026-12-28", now)).toEqual([]);
  expect(offerSlots(hourglass, "2027-01-09", now)).toEqual([]);
  expect(offerSlots(hourglass, "2027-01-06", now)).toMatchObject([{ start: "14:00", end: "20:00" }]);
  expect(dayDealsForVisit(hourglass, "2027-01-06", now)[0]?.title).toContain("£18");
  expect(dayDealsForVisit(hourglass, "2027-01-08", now)[0]?.title).toContain("Prosecco");
  const juice = schedule("venue-uk-n2296702410");
  expect(offerSlots(juice, "2027-01-09", now)).toMatchObject([{ start: "15:00", end: "22:00" }]);
  expect(offerSlots(juice, "2027-01-10", now)).toMatchObject([{ start: "17:00", end: "22:00" }]);
  expect(offerSlots(juice, "2027-01-11", now)).toEqual([]);
});

it("keeps three distinct calendar choices at Poco Sociale and drops the old Sunday session", () => {
  const poco = schedule("venue-uk-n12636297193");
  const slots = slotsForVisit(poco, "2027-01-07", "19:59", now);
  expect(slots).toHaveLength(3);
  expect(new Set(slots.map(offerSlotKey)).size).toBe(3);
  expect(offerSlots(poco, "2027-01-10", now)).toEqual([]);
  expect(slotsForVisit(poco, "2027-01-07", "20:00", now)).toEqual([]);
  expect(offerSlots(poco, "2027-02-04", Date.parse("2027-02-04T14:00:00Z"))).toEqual([]);
});
