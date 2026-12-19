import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T12:00Z");
function pub() {
  const matches = publishedOffers.filter(p => p.venueId === "venue-uk-n1293191731");
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

it("limits loyalty pints to open hours and ends them at 20:00 on Thursday", () => {
  const venue = pub();
  const thursday = "2027-01-07";
  const monday = "2027-01-04";
  expect(slotsForVisit(venue, monday, "09:59", now)).toEqual([]);
  expect(slotsForVisit(venue, monday, "10:00", now)[0]?.title).toContain("loyalty");
  expect(slotsForVisit(venue, monday, "23:00", now)).toEqual([]);
  const both = slotsForVisit(venue, thursday, "19:59", now);
  expect(new Set(both.map(offerSlotKey)).size).toBe(2);
  expect(both.find(s => s.title.includes("£4.30"))?.terms).toContain("bottle of Corona");
  expect(slotsForVisit(venue, thursday, "20:00", now).map(s => s.title)).toEqual(["Two cocktails for £6.50"]);
  expect(slotsForVisit(venue, thursday, "23:00", now)).toEqual([]);
  expect(slotsForVisit(venue, "2027-01-08", "16:00", now)).toEqual([]);
});

it("keeps qualifying meals separate and applies the lunch cutoff", () => {
  const venue = pub();
  const tuesday = "2027-01-05";
  const meals = (at: number) => dayDealsForVisit(venue, tuesday, at).filter(d => d.title.startsWith("Free"));
  expect(meals(now)).toHaveLength(2);
  expect(meals(Date.parse(tuesday + "T16:00Z"))).toHaveLength(1);
  expect(meals(Date.parse(tuesday + "T19:00Z"))).toHaveLength(0);
  expect(dayDealsForVisit(venue, "2027-01-08", now).some(d => d.terms.includes("tea"))).toBe(true);
  for (const date of ["2026-12-24", "2026-12-25", "2026-12-31", "2027-01-01", "2027-01-21"]) {
    expect(offerSlots(venue, date, now)).toEqual([]);
    expect(dayDealsForVisit(venue, date, now)).toEqual([]);
  }
});

it("shows the breakfast refill price without inventing an end time or a single cup", () => {
  const venue = pub();
  const sunday = "2026-12-20";
  const deals = dayDealsForVisit(venue, sunday, now);
  expect(deals).toHaveLength(1);
  expect(deals[0]).toMatchObject({
    title: "Unlimited self-service tea and coffee for £2",
    source: "https://loafdunstable.co.uk/menu",
  });
  expect(deals[0]?.terms).toContain("Breakfast");
  expect(slotsForVisit(venue, sunday, "10:00", now)).toEqual([]);
});
