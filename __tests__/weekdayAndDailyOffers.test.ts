import { expect, it } from "vitest";
import { dayDealsForVisit, offerEndKey, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2027-01-04T08:00:00Z");

function at(id: string) {
  const matches = publishedOffers.filter((pub) => pub.venueId === "venue-uk-" + id);
  expect(matches, id).toHaveLength(1);
  return matches[0]!;
}

it("distinguishes the Shoreditch pint pair from the cocktail pair in the finder and calendar", () => {
  const pub = at("n1963875541");
  const visit = (time: string) => slotsForVisit(pub, "2027-01-08", time, now);
  expect(visit("14:59")).toEqual([]);
  const offers = visit("15:00");
  expect(offers.map((offer) => offer.title)).toEqual(["Two pints of Budweiser for £9", "Two selected cocktails for £15"]);
  expect(offers.every((offer) => !offer.pintDeal)).toBe(true);
  expect(new Set(offers.map(offerSlotKey)).size).toBe(2);
  expect(new Set(offers.map(offerEndKey)).size).toBe(2);
  expect(visit("18:59")).toEqual(offers);
  expect(visit("19:00")).toEqual([]);
  expect(offerSlots(pub, "2027-01-09", now)).toEqual([]);
});

it("keeps the free membership condition with the single-pint offer on confirmed weekdays", () => {
  const pub = at("n3358823520");
  expect(slotsForVisit(pub, "2027-01-08", "17:00", now)).toMatchObject([
    { title: "Members get £5 pints", terms: expect.stringContaining("Free membership required"), pintDeal: true },
  ]);
  expect(slotsForVisit(pub, "2027-01-08", "20:00", now)).toEqual([]);
  for (const day of ["09", "10", "27"]) expect(offerSlots(pub, "2027-01-" + day, now)).toEqual([]);
  expect(offerSlots(pub, "2027-01-01", Date.parse("2026-12-29T14:00Z"))).toEqual([]);
});

it("requires the whole Manchester purchase even when two draught pints qualify", () => {
  const pub = at("n14290599201");
  const sun = (time: string) => slotsForVisit(pub, "2027-01-10", time, now);
  expect(sun("18:59")).toEqual([]);
  expect(sun("19:00")).toMatchObject([{ title: "Two Madri pints for £11", terms: expect.stringContaining("three bottles of Cruzcampo") }]);
  expect(sun("22:59")[0]?.pintDeal).toBeUndefined();
  expect(sun("23:00")).toEqual([]);
  expect(offerSlots(pub, "2027-01-08", now)).toEqual([]);
});

it.each(["n4719455375", "n3012187525", "n700447199", "n30730151", "w265073309", "w649543663"])(
  "shows the wine top-up only on Fridays and keeps daily cocktails out of timed results at %s",
  (id) => {
    const pub = at(id);
    expect(dayDealsForVisit(pub, "2027-01-08", now).map((deal) => deal.title)).toEqual([
      "Two classic cocktails for £10", "Finish the bottle free on Fridays",
    ]);
    expect(dayDealsForVisit(pub, "2027-01-08", now)[1]?.terms).toContain("two 250ml glasses");
    expect(dayDealsForVisit(pub, "2027-01-09", now)).toHaveLength(1);
    const windows = offerSlots(pub, "2027-01-08", now);
    if (id === "n3012187525") {
      expect(windows).toMatchObject([{
        title: "Lunch and a drink from £8.99",
        source: "https://www.milltavernflint.com/food/",
      }]);
      expect(slotsForVisit(pub, "2027-01-08", "17:00", now)).toEqual([]);
    } else {
      expect(windows).toEqual([]);
    }
    expect(dayDealsForVisit(pub, "2027-01-27", now)).toEqual([]);
  },
);

it("keeps the holiday park promotion separate from regular beer prices and calendar slots", () => {
  const pub = at("n8958402711");
  for (const date of ["2027-01-05", "2027-01-09", "2027-01-10"]) {
    expect(dayDealsForVisit(pub, date, now)).toMatchObject([{ title: "Selected pints for £2.80", terms: expect.stringContaining("Strongbow") }]);
    expect(offerSlots(pub, date, now)).toEqual([]);
  }
});

it("keeps the two Camberley bottle offers distinct from all-day purchases and top-ups", () => {
  const pub = at("n2657956790");
  const deals = slotsForVisit(pub, "2027-01-07", "17:00", now);
  expect(deals).toHaveLength(2);
  expect(new Set(deals.map(offerEndKey)).size).toBe(2);
  expect(deals[0]?.title).toContain("£19");
  expect(deals[1]?.terms).toContain("two large glasses");
  expect(slotsForVisit(pub, "2027-01-07", "20:00", now)).toEqual([]);
  expect(offerSlots(pub, "2027-01-10", now)).toEqual([]);
  const daily = dayDealsForVisit(pub, "2027-01-10", now);
  expect(daily).toHaveLength(7);
  expect(daily.some((deal) => deal.terms.includes("Pub Perks card"))).toBe(true);
  expect(daily.filter((deal) => deal.terms.includes("25ml to 50ml"))).toHaveLength(2);
});

it("uses Dean Street opening hours and excludes Saturday even though the bar opens", () => {
  const pub = at("w172297018");
  for (const [day, start, end] of [["06", "16:00", "23:00"], ["07", "16:00", "23:00"], ["08", "12:00", "00:00"], ["10", "12:00", "22:00"]]) {
    expect(offerSlots(pub, "2027-01-" + day, now)).toMatchObject([{ start, end, terms: expect.stringContaining("same starred cocktail") }]);
  }
  for (const day of ["04", "05", "09"]) expect(offerSlots(pub, "2027-01-" + day, now)).toEqual([]);
  expect(slotsForVisit(pub, "2027-01-08", "23:59", now)).toHaveLength(1);
  expect(slotsForVisit(pub, "2027-01-09", "00:00", now)).toEqual([]);
});
