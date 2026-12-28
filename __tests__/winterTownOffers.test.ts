import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2027-01-04T10:00:00Z");
function branch(id: string) {
  const matches = publishedOffers.filter((row) => row.venueId === id);
  expect(matches, id).toHaveLength(1);
  return matches[0]!;
}

it("keeps the Welling and Tewin offers on separate Rose and Crown branches", () => {
  const welling = branch("venue-uk-n5318857043");
  const tewin = branch("venue-uk-n26164939");
  const lunch = slotsForVisit(welling, "2027-01-06", "12:00", now);
  expect(lunch.map((item) => item.title)).toEqual(["Draught beer for £5", "Double house spirit and mixer for £5", "Three bottles for £10"]);
  expect(new Set(lunch.map(offerSlotKey)).size).toBe(3);
  expect(slotsForVisit(welling, "2027-01-06", "15:00", now)).toEqual([]);
  expect(offerSlots(welling, "2027-01-09", now)).toEqual([]);
  expect(offerSlots(tewin, "2027-01-06", now)).toMatchObject([{ start: "12:00", end: "20:00", title: "Pie and a drink for £16" }]);
  expect(dayDealsForVisit(tewin, "2027-01-08", now)).toMatchObject([{ title: "Bottle of Prosecco for £20" }]);
  expect(slotsForVisit(tewin, "2027-01-09", "18:00", now)).toEqual([]);
});

it("separates a supplement from a meal and leaves the gap between Saturday food services", () => {
  const belle = branch("venue-uk-w218714898");
  const friday = slotsForVisit(belle, "2027-01-08", "17:00", now);
  expect(friday).toHaveLength(2);
  expect(friday.map((s) => s.title)).toContain("£1 off selected drinks");
  expect(dayDealsForVisit(belle, "2027-01-09", now)).toMatchObject([{ title: "Burger and a pint for £19" }]);
  const five = branch("venue-uk-n304736523");
  expect(offerSlots(five, "2027-01-09", now)).toMatchObject([
    { start: "12:00", end: "15:00" }, { start: "18:00", end: "21:00" },
  ]);
  expect(slotsForVisit(five, "2027-01-09", "16:00", now)).toEqual([]);
});

it("shows the correct Wednesday and Friday package prices without a timed claim", () => {
  for (const [id, price] of [
    ["venue-uk-n1567280887", "£11.95"], ["venue-uk-n344942096", "£9.95"], ["venue-uk-w1042222567", "£9.95"],
    ["venue-uk-w107701080", "£9.95"], ["venue-uk-w250925438", "£9.95"], ["venue-uk-w454490339", "£9.95"],
    ["venue-uk-w617081515", "£9.95"],
  ] as const) {
    const pub = branch(id);
    expect(dayDealsForVisit(pub, "2027-01-06", now)).toMatchObject([{ title: "Burger and a pint for " + price }]);
    expect(dayDealsForVisit(pub, "2027-01-08", now)).toMatchObject([{ title: "Bottle of fizz for £12.99" }]);
    expect(offerSlots(pub, "2027-01-06", now)).toEqual([]);
    expect(dayDealsForVisit(pub, "2027-01-07", now)).toEqual([]);
    expect(dayDealsForVisit(pub, "2027-02-03", Date.parse("2027-02-03T15:00:00Z"))).toEqual([]);
  }
});

it("keeps the Quayside weekday prices out of its weekend two-for-one list", () => {
  const pub = branch("venue-uk-n1455197867");
  const monday = dayDealsForVisit(pub, "2027-01-04", now);
  const sunday = dayDealsForVisit(pub, "2027-01-10", now);
  expect(monday).toHaveLength(3);
  expect(sunday).toHaveLength(2);
  const lines = sunday.map((q) => q.terms.split("\n").filter((line) => line.startsWith("£")));
  expect(lines.map((menu) => menu.length).sort()).toEqual([4, 5]);
  for (const menu of lines) {
    expect(menu.every((line) => line.split("£").length === 2)).toBe(true);
  }
  expect(sunday.every((q) => q.terms.includes("sharing"))).toBe(true);
  expect(sunday.some((q) => q.terms.includes("£7.25") && q.terms.includes("£8.25"))).toBe(true);
  expect(sunday.some((q) => q.terms.includes("£13.45") && q.terms.includes("£14.45"))).toBe(true);
  // Only the two meal deals have hours. The drink-only offers stay on their advertised days.
  expect(offerSlots(pub, "2027-01-04", now)).toMatchObject([
    { title: "Lunch and a soft drink from £8", start: "12:00", end: "16:00" },
    { title: "One course and a drink for £13", start: "16:00", end: "21:00" },
  ]);
  expect(offerSlots(pub, "2027-01-10", now)).toEqual([]);
  expect(untimedBranchOffers(pub.venueId)?.deals).toHaveLength(2);
  expect(dayDealsForVisit(pub, "2027-01-01", Date.parse("2026-12-30T11:00:00Z"))).toEqual([]);
});

it("uses the actual branch prices for untimed bottles and cans", () => {
  const pluen = untimedBranchOffers("venue-uk-n1179072414");
  const kingsway = untimedBranchOffers("venue-uk-w105178849");
  expect(pluen?.deals).toHaveLength(4);
  expect(kingsway?.deals).toHaveLength(5);
  expect(pluen?.deals.map((d) => d.title)).toContain("Three WKD cans for £6.50");
  expect(kingsway?.deals.map((d) => d.title)).toContain("Three WKD cans for £8.50");
  expect(pluen?.deals.every((d) => d.url?.includes("/tairpluen-bridgend/"))).toBe(true);
  const winston = branch("venue-mcr-m04ib2");
  expect(untimedBranchOffers(winston.venueId)?.deals).toHaveLength(2);
  expect(dayDealsForVisit(winston, "2027-01-08", now)).toMatchObject([{ title: "White or rosé Prosecco for £14.45" }]);
});
