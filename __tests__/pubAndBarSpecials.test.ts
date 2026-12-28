import { expect, it } from "vitest";
import { dayDealsForVisit, offerEndKey, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2027-01-04T08:00:00Z");

function at(id: string) {
  const matches = publishedOffers.filter((pub) => pub.venueId === "venue-uk-" + id);
  expect(matches, id).toHaveLength(1);
  return matches[0]!;
}

it("keeps the £5 Bondi Green pints separate from cocktails, champagne and meals", () => {
  const pub = at("n14170132810");
  const visit = (time: string) => slotsForVisit(pub, "2027-01-08", time, now);
  expect(visit("15:59")).toEqual([]);
  const slots = visit("16:00");
  expect(slots.map((slot) => slot.title)).toEqual(["£5 pints", "£10 cocktails", "£10 champagne"]);
  expect(slots.filter((slot) => slot.pintDeal).map((slot) => slot.title)).toEqual(["£5 pints"]);
  expect(new Set(slots.map(offerEndKey)).size).toBe(3);
  expect(visit("19:00")).toEqual([]);
  expect(offerSlots(pub, "2027-01-09", now)).toEqual([]);
  expect(offerSlots(pub, "2027-01-01", Date.parse("2026-12-29T12:00Z"))).toEqual([]);
  expect(dayDealsForVisit(pub, "2027-01-10", now)).toHaveLength(2);
  expect(dayDealsForVisit(pub, "2027-01-04", now)).toMatchObject([{ title: "Chicken parmigiana and a drink for £20" }]);
});

it("ends the Crawley spirits at midnight but keeps the four group deals until 4am", () => {
  const pub = at("w43890718");
  const visit = (day: string, time: string) => slotsForVisit(pub, "2027-01-" + day, time, now);
  expect(visit("08", "19:59")).toEqual([]);
  const friday = visit("08", "23:59");
  expect(friday).toHaveLength(6);
  expect(new Set(friday.map(offerSlotKey)).size).toBe(6);
  for (const day of ["09", "10"]) {
    const after = visit(day, "00:00");
    expect(after.map((slot) => slot.title)).toEqual([
      "Two cocktails for £12", "Two BuzzBallz for £10", "Four shots for £10", "Three bombs for £10",
    ]);
    expect(visit(day, "03:59")).toEqual(after);
    expect(visit(day, "04:00")).toEqual([]);
  }
  expect(visit("10", "21:00")).toEqual([]);
});

it("uses the Manchester bar opening times and keeps student prices conditional", () => {
  const tokyo = at("n6360996545");
  for (const [day, start] of [["07", "16:00"], ["08", "15:00"], ["09", "12:00"], ["10", "13:00"]]) {
    expect(offerSlots(tokyo, "2027-01-" + day, now)).toMatchObject([
      { start, end: "19:00", title: "San Miguel pint for £5", pintDeal: true },
    ]);
  }
  expect(offerSlots(tokyo, "2027-01-06", now)).toEqual([]);
  const students = at("n6360996551");
  expect(offerSlots(students, "2027-01-08", now)).toEqual([]);
  for (const day of ["06", "07", "08"]) {
    const deals = dayDealsForVisit(students, "2027-01-" + day, now);
    expect(deals[0]?.title).toContain("Students");
    expect(deals[0]?.title).toContain("£3.50");
    expect(deals[0]?.terms).toContain("18+");
  }
  for (const day of ["04", "05", "09", "10"]) expect(dayDealsForVisit(students, "2027-01-" + day, now)).toEqual([]);
});

it("shows offers with no specific hours only on their stated days", () => {
  for (const [id, included, excluded, term] of [
    ["n11665706917", "08", "09", "Happy hour"],
    ["w69669127", "07", "08", "175ml"],
  ] as const) {
    const pub = at(id);
    expect(dayDealsForVisit(pub, "2027-01-" + included, now)[0]?.terms).toContain(term);
    expect(dayDealsForVisit(pub, "2027-01-" + excluded, now)).toEqual([]);
    expect(offerSlots(pub, "2027-01-" + included, now)).toEqual([]);
  }
});

it("uses each branch's purchase, day and price", () => {
  const turnpike = at("w327943327");
  expect(dayDealsForVisit(turnpike, "2027-01-08", now)).toHaveLength(2);
  expect(dayDealsForVisit(turnpike, "2027-01-09", now)).toHaveLength(1);
  const pub = at("w532466906");
  const chester = slotsForVisit(pub, "2027-01-07", "17:00", now);
  expect(chester.map((slot) => slot.title)).toEqual(["Bottle of L’Evento prosecco for £17", "Finish the wine bottle free"]);
  expect(dayDealsForVisit(pub, "2027-01-07", now).map((deal) => deal.title)).toContain("Two cocktails for £9.90");
  expect(slotsForVisit(pub, "2027-01-07", "20:00", now)).toEqual([]);
  const stainland = at("w441083400");
  expect(slotsForVisit(stainland, "2027-01-09", "20:00", now)).toMatchObject([{ title: "Two cocktails for £14" }]);
  expect(slotsForVisit(stainland, "2027-01-09", "23:00", now)).toEqual([]);
});
