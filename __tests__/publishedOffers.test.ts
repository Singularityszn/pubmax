import { expect, it } from "vitest";
import { dayDealsForVisit, offerDate, offerSlotKey, offerSlots } from "@/lib/operatorOffers";
import { untimedBranchOffers, untimedDealVenueIds } from "@/lib/branchSpecialOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-19T13:00:00Z");
function pub(id: string) {
  return publishedOffers.find((offer) => offer.venueId === "venue-uk-" + id)!;
}

it("moves the Little Beech schedule and its separate deal to the confirmed building only", () => {
  expect(pub("n338352853")).toBeUndefined();
  expect(untimedDealVenueIds).not.toContain("venue-uk-n338352853");
  expect(untimedBranchOffers("venue-uk-n338352853")).toBeUndefined();
  expect(pub("w579339626")).toMatchObject({
    name: "The Little Beech", lat: 52.47492, lng: -2.0404, source: "https://beechtreeinn.co.uk/",
    checkedAt: "2026-12-19T20:41:36.437Z",
  });
  expect(untimedBranchOffers("venue-uk-w579339626")?.source).toBe("https://beechtreeinn.co.uk/");
  expect(pub("n14307698829")?.source).toBe("https://www.therisingse1.com/");
});

it("keeps former offers off new operators and locations without a confirmed successor", () => {
  for (const id of ["n4516764294", "w135794570", "w193375861"]) {
    expect(pub(id)).toBeUndefined();
    expect(untimedBranchOffers("venue-uk-" + id)).toBeUndefined();
  }
});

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
