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

it("keeps all three King's Cross drinks inside the same January happy hour", () => {
  const venue = pub("n12855041571");
  const checked = Date.parse("2026-12-27T12:00Z");
  for (const date of ["2026-12-29", "2026-12-30", "2027-01-03", "2027-01-04"]) {
    expect(dayDealsForVisit(venue, date, checked)).toEqual([]);
    const slots = offerSlots(venue, date, checked);
    if (date === "2027-01-04") {
      expect(slots.map(slot => slot.title).sort()).toEqual(["Bottle of Prosecco for £25", "Selected spritzes for £7", "£4 pints of Amstel"]);
      for (const slot of slots) expect(slot).toMatchObject({ start: "15:00", end: "19:00" });
    } else expect(slots).toEqual([]);
  }
});
