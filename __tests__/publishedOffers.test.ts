import { expect, it } from "vitest";
import { dayDealsForVisit, offerDate, offerSlotKey, offerSlots } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T13:00:00Z");
function pub(id: string) {
  return publishedOffers.find((offer) => offer.venueId === "venue-uk-" + id)!;
}

it("lists each pub once and gives simultaneous offers different calendar keys", () => {
  const ids = publishedOffers.map((offer) => offer.venueId);
  expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  const dates = Array.from({ length: 31 }, (_, offset) => offerDate(now, offset));
  const clashes = publishedOffers.flatMap((offer) => dates.flatMap((date) => {
    const keys = offerSlots(offer, date, now).map(offerSlotKey);
    return keys.filter((key, index) => keys.indexOf(key) !== index).map((key) => `${offer.venueId} ${date} ${key}`);
  }));
  expect(clashes).toEqual([]);
});

it("replaces regular deals on the specific date and honours the cutoff and the original check", () => {
  const venue = pub("w673173603");
  const date = "2026-12-31";
  const withWeekly = {
    ...venue,
    dayDeals: [{ days: [4], title: "Regular Thursday" }],
    dayExceptions: { [date]: [{ title: "Holiday only", until: "19:00" }] },
  };
  expect(dayDealsForVisit(withWeekly, date, Date.parse(venue.checkedAt) - 1)).toEqual([]);
  expect(dayDealsForVisit(withWeekly, date, Date.parse("2026-12-31T18:59Z")).map(x => x.title)).toEqual(["Holiday only"]);
  expect(dayDealsForVisit(withWeekly, date, Date.parse("2026-12-31T19:00Z"))).toEqual([]);
  expect(dayDealsForVisit({ ...withWeekly, exceptions: {}, dayExceptions: { [date]: [] } }, date, now)).toEqual([]);
  expect(dayDealsForVisit({ ...withWeekly, endDate: "2026-12-30" }, date, now)).toEqual([]);
});

it("keeps entry conditions separate and never prices a meal from an upgrade", async () => {
  const { offerFacts } = await import("@/lib/offerFacts");
  const deal = offerFacts({ title: "Burger and a pint for £12", terms: "Walk-ins welcome. Bookings for eight or more require a deposit." });
  expect(deal).toMatchObject({ meal: true, walkIn: true, deposit: true, minimum: null, total: 1200 });
  expect(offerFacts({ title: "Free entry", terms: "No deposit. No walk-ins." })).toMatchObject({ walkIn: false, deposit: false, minimum: null });
  expect(offerFacts({ title: "Lunch", terms: "No minimum spend." }).minimum).toBe(false);
  expect(offerFacts({ title: "Lunch", terms: "Booked tables may have a minimum spend." }).minimum).toBeNull();
  expect(offerFacts({ title: "Lunch", terms: "Minimum spend of £50 per table." }).minimum).toBe(true);
  expect(offerFacts({ title: "Lunch", terms: "A deposit may apply." }).deposit).toBeNull();
  expect(offerFacts({ title: "Burger and a drink from £13", terms: "Pint upgrade £2 extra." }).total).toBeNull();
});
