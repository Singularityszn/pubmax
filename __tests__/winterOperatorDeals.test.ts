import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T11:00:00Z");
function pub(id: string) {
  const matches = publishedOffers.filter((p) => p.venueId === "venue-uk-" + id);
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

it("respects the December cocktail blackout without hiding the weekday small plates deal", () => {
  const venue = pub("w371360108");
  expect(offerSlots(venue, "2026-12-21", now)).toEqual([]);
  const monday = dayDealsForVisit(venue, "2026-12-21", now);
  expect(monday.find((d) => d.title.includes("£35"))?.terms).toContain("£5 extra");
  expect(monday.find((d) => d.title.includes("£8"))?.title).toContain("alcohol-free");
  expect(dayDealsForVisit(venue, "2026-12-25", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-01", now)).toEqual([]);
  expect(slotsForVisit(venue, "2027-01-04", "21:59", now)[0]?.title).toContain("£16");
  expect(slotsForVisit(venue, "2027-01-04", "22:00", now)).toEqual([]);
  expect(slotsForVisit(venue, "2027-01-08", "22:30", now)[0]?.title).toContain("£16");
  const friday = dayDealsForVisit(venue, "2027-01-08", now).find((d) => d.title.includes("30%"));
  expect(friday?.terms).toContain("Rewards app");
  expect(friday?.terms).toContain("Prosecco");
  expect(offerSlots(venue, "2027-01-22", now)).toEqual([]);
});

it("limits happy hour to the stated Tuesday to Friday schedule", () => {
  const venue = pub("n26040005");
  expect(offerSlots(venue, "2026-12-21", now)).toEqual([]);
  expect(slotsForVisit(venue, "2026-12-22", "16:00", now)[0]?.terms).toContain("Limping Fox Lager");
  expect(slotsForVisit(venue, "2026-12-22", "19:00", now)).toEqual([]);
});

it("retains pensioner eligibility and the meal condition", () => {
  const offer = offerSlots(pub("w1247379862"), "2027-01-07", now)[0]!;
  expect(offer.title).toContain("Pensioners");
  expect(offer.terms).toContain("tea or coffee");
  expect(offer.terms).toContain("10%");
});

it("keeps jam night out of timed results when only its start is known", () => {
  const venue = pub("n480759438");
  expect(offerSlots(venue, "2026-12-22", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-22", now)[0]?.terms).toContain("20:00");
});

it("excludes December and shows the booking requirement for afternoon tea", () => {
  const venue = pub("w396802599");
  expect(offerSlots(venue, "2026-12-23", now)).toEqual([]);
  expect(offerSlots(venue, "2027-01-06", now)[0]?.terms).toContain("48 hours");
});

it.each(["w1016865747", "n331448109"])("uses the local weekday hours and Christmas exclusions at %s", (id) => {
  const venue = pub(id);
  expect(offerSlots(venue, "2026-12-30", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2026-12-30", now).map((d) => d.title)).toEqual([
    "Three small plates and a bottle of wine for £35", "Two alcohol-free cocktails for £8",
  ]);
  expect(slotsForVisit(venue, "2027-01-04", "22:59", now)[0]?.title).toContain("£16");
  expect(slotsForVisit(venue, "2027-01-04", "23:00", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-08", now).find((d) => d.title.includes("30%"))?.terms).toContain("Rewards app");
});

it("distinguishes the two Rose and Crown branches and restricts cask pints to Tuesdays", () => {
  const venue = pub("w281164293");
  expect(venue.address).toContain("Rickmansworth");
  expect(dayDealsForVisit(venue, "2026-12-22", now)[0]?.title).toBe("Cask pints for £4");
  expect(dayDealsForVisit(venue, "2026-12-23", now)).toEqual([]);
  expect(pub("n331448109").address).toContain("Kings Langley");
});

it("limits the Worfield burger bundle to Thursday evening and keeps summer cocktails out", () => {
  const venue = pub("w925812283");
  expect(slotsForVisit(venue, "2027-01-07", "17:00", now)[0]?.title).toContain("Burger");
  expect(slotsForVisit(venue, "2027-01-07", "20:00", now)).toEqual([]);
  expect(offerSlots(venue, "2026-12-24", now)).toEqual([]);
  expect(dayDealsForVisit(venue, "2027-01-08", now).map((d) => d.title)).toEqual(["Indian mixed grill and a drink for £19.95"]);
});

it("preserves the advertised Prosecco serving and the Wednesday evening restriction", () => {
  const friday = (id: string) => dayDealsForVisit(pub(id), "2027-01-08", now)[0]!;
  expect(friday("n253469671").title).toContain("Bottle");
  expect(friday("n3681486426").title).not.toMatch(/bottle/i);
  expect(dayDealsForVisit(pub("n457874235"), "2026-12-23", now)[0]?.terms).toContain("evening");
});

it("retains the two-glass minimum in Chelmsford and the advance arrangement in Ingham", () => {
  expect(dayDealsForVisit(pub("w333987874"), "2026-12-22", now)[0]?.terms).toContain("two large glasses");
  expect(dayDealsForVisit(pub("n1073079334"), "2026-12-21", now)[0]?.terms).toContain("in advance");
});
