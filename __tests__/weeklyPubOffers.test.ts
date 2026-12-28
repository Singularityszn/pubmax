import { expect, it } from "vitest";
import { dayDealsForVisit, offerEndKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2027-01-04T08:00:00Z");

function at(id: string) {
  const pubs = publishedOffers.filter((pub) => pub.venueId === "venue-uk-" + id);
  expect(pubs, id).toHaveLength(1);
  return pubs[0]!;
}

it("keeps Firebug's Wednesday deal after midnight without extending the other offers", () => {
  const pub = at("n27221776");
  const evening = slotsForVisit(pub, "2027-01-06", "18:00", now);
  expect(evening.map((deal) => deal.title).sort()).toEqual([
    "Happy hour cocktails from £6", "Happy hour shooters for £5", "Wednesday Quicktails for £5",
  ]);
  const early = (time: string) => slotsForVisit(pub, "2027-01-07", time, now);
  expect(early("03:59").map((deal) => deal.title)).toEqual(["Wednesday Quicktails for £5"]);
  expect(early("04:00")).toEqual([]);
});

it("ends the Wednesday Quicktails offer at midnight before New Year's Eve", () => {
  const pub = at("n27221776");
  const before = Date.parse("2026-12-29T08:00:00Z");
  const evening = slotsForVisit(pub, "2026-12-30", "23:59", before);
  expect(evening.map((slot) => [slot.title, slot.end])).toEqual([["Wednesday Quicktails for £5", "00:00"]]);
  expect(evening[0]!.terms).not.toMatch(/until 4am/i);
  expect(slotsForVisit(pub, "2026-12-31", "00:00", before)).toEqual([]);
});

it("keeps the three Carriage House sessions separate from all-day meal deals", () => {
  const pub = at("w454515950");
  const atTime = (day: string, time: string) => slotsForVisit(pub, "2027-01-" + day, time, now);
  expect(atTime("07", "15:59")).toEqual([]);
  expect(atTime("07", "16:00")).toMatchObject([{ title: "Half-price draught beers and house wine" }]);
  expect(atTime("07", "20:00")).toEqual([]);
  expect(atTime("08", "12:00")).toMatchObject([{ title: "Fish and a drink for £16" }]);
  expect(atTime("10", "15:59")).toMatchObject([{ title: "Roast and a beer for £20" }]);
  expect(atTime("10", "16:00")).toEqual([]);
  const thursday = dayDealsForVisit(pub, "2027-01-07", now);
  expect(thursday.map((d) => d.title)).toEqual(["Pie and a pint for £17"]);
  expect(atTime("07", "17:15").some((s) => s.pintDeal)).toBe(false);
});

it("keeps the meal supplement on the right branch and its own source", () => {
  for (const [id, expected, foodDay] of [
    ["n976591275", "steak and mushroom", "09"], ["w904633208", "steak and mushroom", "09"], ["w1090216351", "sirloin", "08"],
  ] as const) {
    const pub = at(id);
    const slots = slotsForVisit(pub, "2027-01-" + foodDay, "12:00", now);
    expect(slots).toHaveLength(1);
    expect(slots[0]?.terms).toContain(expected);
    expect(slots[0]?.source).toMatch(/\/food\/$/);
    expect(slots[0]?.source).not.toBe(pub.source);
    expect(slotsForVisit(pub, "2027-01-" + foodDay, "17:00", now)).toEqual([]);
    expect(offerSlots(pub, "2027-01-10", now)).toEqual([]);
  }
});

it("preserves both Bedworth wine options and the pub card requirement", () => {
  const plough = at("w256208208");
  const slots = slotsForVisit(plough, "2027-01-08", "17:00", now);
  expect(slots.map((s) => s.title)).toEqual(["Bottle of L’Evento prosecco for £17", "Finish the wine bottle free"]);
  expect(new Set(slots.map(offerEndKey)).size).toBe(2);
  expect(slotsForVisit(plough, "2027-01-08", "20:00", now)).toEqual([]);
  const sunday = dayDealsForVisit(plough, "2027-01-10", now);
  expect(sunday).toHaveLength(6);
  expect(sunday.find((d) => d.title.includes("refill"))?.terms).toContain("Pub Perks");
});

it("keeps the East Halton curry separate from the Market Overton pie", () => {
  const black = at("n4060841523");
  expect(dayDealsForVisit(black, "2027-01-05", now)[0]?.title).toContain("£12.50");
  expect(dayDealsForVisit(black, "2027-01-06", now)).toEqual([]);
  expect(offerSlots(black, "2027-01-05", now)).toEqual([]);
  const pie = at("n7560592909");
  expect(slotsForVisit(pie, "2027-01-06", "17:30", now)[0]?.title).toContain("£19.50");
  expect(slotsForVisit(pie, "2027-01-06", "21:00", now)).toEqual([]);
});

it("leaves an open-ended Friday price off the clock and puts Sunday on the right day", () => {
  const bird = at("n2583460339");
  expect(dayDealsForVisit(bird, "2027-01-08", now)[0]?.terms).toContain("5pm until late");
  expect(offerSlots(bird, "2027-01-08", now)).toEqual([]);
  const pub = at("w294960707");
  expect(dayDealsForVisit(pub, "2027-01-09", now)).toEqual([]);
  expect(dayDealsForVisit(pub, "2027-01-10", now)[0]?.title).toBe("Two cocktails for £15");
});
