import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { specialOfferEntries } from "@/lib/branchSpecialOffers";

const now = Date.parse("2026-12-20T00:45:00Z");

function pub(id: string) {
  const list = publishedOffers.filter((offer) => offer.venueId === id);
  expect(list).toHaveLength(1);
  return list[0]!;
}

it("keeps simultaneous brunch links distinct and respects the weekday lunch cutoff", () => {
  const hayden = pub("venue-uk-n7099537759");
  const saturday = "2027-01-16";
  const at = (time: string) => slotsForVisit(hayden, saturday, time, now).map(offerSlotKey);
  expect(new Set(at("09:00")).size).toBe(2);
  expect(new Set(at("10:00")).size).toBe(3);
  expect(at("12:00")).toEqual([]);
  expect(slotsForVisit(hayden, "2027-01-11", "15:59", now)).toHaveLength(2);
  expect(slotsForVisit(hayden, "2027-01-11", "16:00", now)).toMatchObject([{ title: "Two cocktails for £12" }]);
  expect(slotsForVisit(hayden, "2027-01-11", "19:00", now)).toEqual([]);
});

it("limits Harbour pints to Wednesdays and keeps the earlier check date", () => {
  const hayden = pub("venue-uk-n7099537759");
  expect(dayDealsForVisit(hayden, "2026-12-30", now)).toMatchObject([{
    title: "Harbour pints for £5", checkedAt: "2026-12-04T19:24:19.228689+00:00",
  }]);
  expect(dayDealsForVisit(hayden, "2026-12-29", now)).toEqual([]);
  expect(dayDealsForVisit(hayden, "2027-01-06", now)).toEqual([]);
});

it("ends Friday cocktails at 1am on Saturday and blocks the extra closure", () => {
  const colts = pub("venue-1g0y58p");
  expect(slotsForVisit(colts, "2027-01-16", "00:59", now)).toMatchObject([{
    title: "Two selected cocktails for £16", date: "2027-01-15",
  }]);
  expect(slotsForVisit(colts, "2027-01-16", "01:00", now)).toEqual([]);
  expect(dayDealsForVisit(colts, "2026-12-27", now)).toEqual([]);
  const deals = dayDealsForVisit(colts, "2027-01-10", now);
  expect(deals.find(({ title }) => title.includes("hospitality"))?.terms).toContain("Show ID");
});

it("retains the directory caveat and keeps untimed extras off the calendar", () => {
  const bfi = pub("venue-uk-n13566401973");
  expect(slotsForVisit(bfi, "2027-01-11", "16:00", now)).toMatchObject([{
    source: "https://londonpintfinder.com/pub/bfi-bar-node13566401973/",
    terms: expect.stringContaining("The operator page did not confirm it"),
  }]);
  expect(slotsForVisit(bfi, "2027-01-11", "18:00", now)).toEqual([]);
  const oak = "venue-uk-w487057955";
  const extras = new Map(specialOfferEntries).get(oak)?.offers;
  expect(extras).toMatchObject([{ title: "Add a shot to an affogato for £3" }]);
  expect(offerSlots(pub(oak), "2027-01-16", now)).toMatchObject([{ title: "Breakfast drinks from £4.50" }]);
});
