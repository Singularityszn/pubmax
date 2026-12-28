import { expect, it } from "vitest";
import { dayDealsForVisit, offerEndKey, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2027-01-04T08:00:00Z");

it("offers one pie and a listed drink in Shoeburyness on Tuesday evenings only", () => {
  const angel = find("w1534692609");
  expect(angel.name).toBe("The Angel Inn");
  expect(angel.address).toContain("SS3 8UD");
  expect(angel.source).toBe("https://angelinnpub.co.uk/wp-content/uploads/2026/09/Pie-Pint-Menu-WEB-September-2026.pdf");
  const visit = (time: string) => slotsForVisit(angel, "2027-01-05", time, now);
  expect(visit("16:59")).toEqual([]);
  expect(visit("17:00")).toHaveLength(1);
  const slot = visit("20:59")[0]!;
  expect(slot.title).toBe("Tuesday pie and a drink for £18");
  expect(slot.terms).toContain("No substitutions");
  expect(slot.pintDeal).toBeUndefined();
  expect(visit("21:00")).toEqual([]);
  expect(offerSlots(angel, "2027-01-06", now)).toEqual([]);
  expect(offerSlots(angel, "2027-02-02", now)).toEqual([]);
});

function find(id: string) {
  const matches = publishedOffers.filter((venue) => venue.venueId === "venue-uk-" + id);
  expect(matches, id).toHaveLength(1);
  return matches[0]!;
}

it("keeps the Raven's simultaneous single and two-pint offers apart in the finder and calendar", () => {
  const raven = find("w105885172");
  expect(raven.town).toBe("Ipswich");
  const at = (time: string) => slotsForVisit(raven, "2027-01-07", time, now);
  expect(at("15:59")).toEqual([]);
  const pair = at("16:00");
  expect(pair.map((x) => x.title)).toEqual(["Two pints for £8", "Selected pints or wine for £5"]);
  expect(pair.map((x) => x.pintDeal)).toEqual([undefined, true]);
  expect(pair[0]?.terms).toContain("one transaction");
  expect(pair[1]?.terms).toContain("175ml");
  expect(pair[1]?.terms).toContain("200ml");
  expect(new Set(pair.map(offerEndKey)).size).toBe(2);
  expect(new Set(pair.map(offerSlotKey)).size).toBe(2);
  expect(at("18:59")).toEqual(pair);
  expect(at("19:00")).toEqual([]);
  expect(offerSlots(raven, "2027-01-08", now)).toEqual([]);
});

it("shows named weekday pints with conditions, without creating an all-day calendar event", () => {
  const hotel = find("w1164506162");
  const day = dayDealsForVisit(hotel, "2027-01-04", now);
  expect(day[0]?.title).toContain("£2.85");
  expect(day[0]?.terms).toContain("Monday to Thursday");
  expect(day[0]?.terms).toContain("Subject to availability");
  expect(offerSlots(hotel, "2027-01-04", now)).toEqual([]);
  expect(dayDealsForVisit(hotel, "2027-01-08", now)).toEqual([]);
  expect(dayDealsForVisit(hotel, "2026-12-28", Date.parse("2026-12-27T12:00Z"))).toEqual([]);
  expect(dayDealsForVisit(hotel, "2027-02-01", now)).toEqual([]);
  const cask = find("w973333737");
  expect(cask.title).not.toMatch(/pint/i);
  expect(cask.terms).toContain("size is not stated");
  const deal = find("w1119715722");
  expect(deal.title).toContain("Three pints for £10");
  expect(offerSlots(deal, "2027-01-05", now)).toEqual([]);
});

it("matches the right Golden Lion by location", () => {
  const bottle = find("n370914501");
  const pint = find("n13867558466");
  expect(bottle.town).toBe("Settle");
  expect(pint.town).toBe("Coedpoeth");
  expect(dayDealsForVisit(bottle, "2027-01-08", now)[0]?.title).toContain("£20");
  expect(dayDealsForVisit(pint, "2027-01-08", now)).toEqual([]);
  expect(dayDealsForVisit(pint, "2027-01-05", now).map((d) => d.title)).toEqual([
    "A pint of Foster’s for £3.25", "A pint of cask ale for £2.90",
  ]);
});

it("ends the weekend Hurricane deal at 5pm and keeps its unknown start out of calendars", () => {
  const bar = find("w1161803015");
  const friday = "2027-01-08";
  const until = (time: string) => dayDealsForVisit(bar, friday, Date.parse(friday + "T" + time + ":00Z"));
  expect(until("16:59")[0]?.title).toContain("£12");
  expect(until("17:00")).toEqual([]);
  expect(offerSlots(bar, friday, now)).toEqual([]);
  expect(dayDealsForVisit(bar, "2027-01-10", now)[0]?.title).toContain("all day");
});

it.each([
  ["w1253730859", "06", "17:59", "18:00", "20:59", "21:00", "£45"],
  ["w1135806386", "09", "09:59", "10:00", "11:44", "11:45", "£2.50"],
  ["w762219035", "04", "17:59", "18:00", "18:59", "19:00", "£12"],
  ["w332001437", "10", "11:59", "12:00", "14:59", "15:00", "£3.50"],
  ["w344332565", "05", "15:59", "16:00", "20:59", "21:00", "£58"],
  ["n11940666367", "14", "11:59", "12:00", "16:59", "17:00", "£1.95"],
])("respects the exact service window for %s", (id, day, early, start, last, end, price) => {
  const venue = find(id);
  const visit = (time: string) => slotsForVisit(venue, "2027-01-" + day, time, now);
  expect(visit(early)).toEqual([]);
  const slots = visit(start);
  expect(slots).toHaveLength(1);
  expect(slots[0]?.title).toContain(price);
  expect(slots[0]?.pintDeal).toBeUndefined();
  expect(visit(last)).toEqual(slots);
  expect(visit(end)).toEqual([]);
  expect(offerSlots(venue, "2027-02-" + day, now)).toEqual([]);
});

it("keeps Occidente closed before the university’s published reopening", () => {
  const university = find("n11940666367");
  expect(offerSlots(university, "2027-01-13", now)).toEqual([]);
  expect(offerSlots(university, "2027-01-14", now)[0]?.terms).toContain("Walk-ins");
  expect(offerSlots(university, "2027-01-16", now)).toEqual([]);
});
