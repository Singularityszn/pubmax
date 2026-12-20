import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T10:00Z");
function pub(id: string) {
  const matches = publishedOffers.filter((offer) => offer.venueId === id);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

it("uses each Lounge's closing time and keeps food deals out of timed results", () => {
  const ostello = pub("venue-uk-w230745233");
  expect(offerSlots(ostello, "2026-12-19", now).map((s) => s.end)).toEqual(["00:00"]);
  expect(offerSlots(ostello, "2026-12-21", now).map((s) => s.end)).toEqual(["22:00"]);
  expect(offerSlots(pub("venue-uk-w769601676"), "2026-12-21", now)[0]?.end).toBe("23:00");
  expect(dayDealsForVisit(ostello, "2026-12-22", now)[0]?.terms).toContain("Cruzcampo");
  expect(offerSlots(ostello, "2026-12-25", now)).toEqual([]);
  expect(dayDealsForVisit(ostello, "2026-12-28", now)).toEqual([]);
  expect(offerSlots(ostello, "2027-01-22", now)).toEqual([]);
});

it("respects the Shoreditch closure and the two-for-one limit", () => {
  const balls = pub("venue-uk-w164845189");
  expect(offerSlots(balls, "2026-12-19", now)[0]?.terms).toContain("same");
  for (const date of ["2026-12-20", "2026-12-29", "2027-01-01", "2027-01-04"]) {
    expect(offerSlots(balls, date, now)).toEqual([]);
  }
  expect(offerSlots(balls, "2027-01-02", now)[0]?.end).toBe("19:00");
});

it("separates the student discount from the existing happy hour at the same time", () => {
  const slots = slotsForVisit(pub("venue-uk-w294886276"), "2026-12-21", "16:00", now);
  expect(new Set(slots.map(offerSlotKey)).size).toBe(2);
  expect(slots.some((slot) => slot.terms.includes("valid student ID"))).toBe(true);
});

it("keeps the Saturday steak deal separate from Monday cocktails", () => {
  const kennington = pub("venue-uk-w171081629");
  expect(dayDealsForVisit(kennington, "2026-12-19", now)[0]?.title).toContain("£19.90");
  expect(offerSlots(kennington, "2026-12-21", now)[0]?.title).toContain("£15");
});

it("shows only the booked 90-minute Leeds brunch sittings and the Wednesday wine conditions", () => {
  const decanter = pub("venue-uk-n5576449348");
  const brunch = offerSlots(decanter, "2026-12-19", now);
  expect(brunch.map(({ start, end }) => [start, end])).toEqual([["12:00", "13:30"], ["13:30", "15:00"]]);
  expect(brunch[0]?.terms).toContain("Book");
  expect(dayDealsForVisit(decanter, "2026-12-23", now)[0]?.terms).toContain("full-price");
});

it("keeps all three Cardiff offers distinct until 19:00 and the Packhorse student rate out of time filters", () => {
  const cardiff = pub("venue-uk-n14174754202");
  const open = slotsForVisit(cardiff, "2026-12-21", "16:00", now);
  expect(new Set(open.map(offerSlotKey)).size).toBe(3);
  expect(open.map((slot) => slot.title)).toContain("Amstel pint for £4.50");
  expect(slotsForVisit(cardiff, "2026-12-21", "19:00", now)).toEqual([]);
  expect(slotsForVisit(cardiff, "2027-01-08", "17:00", now)).toEqual([]);
  const packhorse = pub("venue-uk-w451808587");
  expect(dayDealsForVisit(packhorse, "2026-12-20", now)[0]?.terms).toContain("valid student ID");
  expect(offerSlots(packhorse, "2026-12-20", now)).toEqual([]);
});
