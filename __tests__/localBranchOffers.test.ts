import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlotKey, offerSlots } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";

const checked = Date.parse("2026-12-26T05:00:00Z");
const venue = (id: string) => publishedOffers.find((entry) => entry.venueId === id)!;

it("offers the two Cardiff pint prices only in the operator's windows", () => {
  const mocka = venue("venue-uk-n7874013283");
  const friday = offerSlots(mocka, "2027-01-08", checked);
  const saturday = offerSlots(mocka, "2027-01-09", checked);
  expect(friday.filter((slot) => slot.pintDeal)).toMatchObject([
    { title: "Madrí £4.50 or Peroni £5 a pint", start: "15:00", end: "20:00" },
  ]);
  expect(saturday.filter((slot) => slot.pintDeal)).toMatchObject([{ start: "12:00", end: "17:00" }]);
  expect(friday.some((slot) => slot.title === "Two selected cocktails for £12")).toBe(true);
  expect(saturday.some((slot) => slot.title === "Two selected cocktails for £12")).toBe(false);
  expect(friday.every((slot) => slot.terms.includes("event days"))).toBe(true);
  expect(offerSlots(mocka, "2026-12-28", checked)).toEqual([]);
  expect(offerSlots(mocka, "2027-01-09", Date.parse("2027-01-09T17:00:00Z"))).toEqual([]);
});

it("keeps Retro's end time without inventing an opening time or a calendar event", () => {
  const retro = venue("venue-uk-n7874013280");
  expect(offerSlots(retro, "2027-01-09", checked)).toEqual([]);
  expect(dayDealsForVisit(retro, "2027-01-09", checked).some((deal) => deal.title.includes("£4 pints"))).toBe(true);
  expect(dayDealsForVisit(retro, "2027-01-09", Date.parse("2027-01-09T21:00:00Z"))).toEqual([]);
  expect(dayDealsForVisit(retro, "2027-01-08", Date.parse("2027-01-08T22:00:00Z")).length).toBeGreaterThan(0);
  expect(untimedBranchOffers(retro.venueId)?.deals.some((deal) => deal.title === "Four shooters for £15")).toBe(true);
});

it("separates a meal deal from Vero Moderno's shorter happy hour", () => {
  const slots = offerSlots(venue("venue-mcr-18ruxxm"), "2027-01-05", checked);
  expect(slots).toHaveLength(4);
  expect(new Set(slots.map(offerSlotKey)).size).toBe(4);
  expect(slots.filter((slot) => slot.pintDeal)).toMatchObject([{ title: "House beer pints for £5", start: "15:00", end: "18:00" }]);
  expect(slots.find((slot) => slot.title.includes("Two courses"))).toMatchObject({ start: "12:00", end: "17:00" });
});

it("keeps both source checks at the Barrel Drop and gives the overlapping offers different keys", () => {
  const pub = venue("venue-uk-n2383902858");
  const friday = offerSlots(pub, "2027-01-08", checked);
  expect(friday).toHaveLength(2);
  expect(new Set(friday.map(offerSlotKey)).size).toBe(2);
  expect(pub.checkedAt).toBe("2026-12-17T10:09:25.316Z");
  expect(friday.find((slot) => slot.title.includes("house spirit"))?.checkedAt).toBe("2026-12-25T23:27:12.462Z");
  expect(dayDealsForVisit(pub, "2027-01-10", checked)).toHaveLength(2);
});

it("uses only the published dates for The Castle and keeps the last day inclusive", () => {
  const pub = venue("venue-q92xb4");
  expect(offerSlots(pub, "2026-12-26", checked)).toMatchObject([{ title: "Merry Margaritas for £7", start: "12:00", end: "22:00" }]);
  expect(offerSlots(pub, "2027-01-01", checked)).toMatchObject([{ title: "Bloody Marys for £7" }]);
  expect(offerSlots(pub, "2027-01-08", checked)).toEqual([]);
});
