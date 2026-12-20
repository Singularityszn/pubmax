import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-20T00:00:00Z");

function branch(id: string) {
  const results = publishedOffers.filter((pub) => pub.venueId === id);
  expect(results).toHaveLength(1);
  return results[0]!;
}

it("limits the weekend bottle deal to Friday through Sunday and keeps the mixer price local", () => {
  const rushden = branch("venue-uk-n4338638617");
  const deals = (date: string) => dayDealsForVisit(rushden, date, now).map(({ title }) => title);
  expect(deals("2027-01-07")).toContain("Spirit and mixer for £4.19");
  expect(deals("2027-01-07").some((title) => title.includes("£9.99"))).toBe(false);
  for (const date of ["2027-01-08", "2027-01-09", "2027-01-10"]) {
    expect(deals(date)).toContain("Weekend fizz for £9.99 a bottle");
    expect(deals(date).some((title) => /curry|roast/i.test(title))).toBe(false);
    expect(offerSlots(rushden, date, now)).toEqual([]);
  }
  expect(deals("2026-12-25")).toEqual([]);
  const overstone = dayDealsForVisit(branch("venue-uk-w450025539"), "2027-01-11", now);
  expect(overstone.map(({ title }) => title)).toContain("Spirit and mixer for £4.29");
});

it("keeps three Saturday meal prices distinct and preserves the source of a separately checked curry", () => {
  const saturday = (id: string) => dayDealsForVisit(branch(id), "2027-01-09", now).filter((deal) => /curry/.test(deal.title.toLowerCase()));
  for (const [id, price] of [
    ["venue-mcr-218n4u", "£10"], ["venue-uk-w569430572", "£10.50"], ["venue-uk-w191042564", "£11"],
  ] as const) {
    expect(saturday(id)).toMatchObject([{ title: "Saturday curry and drink for " + price, source: expect.stringContaining("cornerstonepubs.co.uk/") }]);
  }
  expect(saturday("venue-uk-w958530403")).toMatchObject([{
    title: "Curry and a drink for £10", source: expect.stringContaining("pubwatchuk.co.uk/"), checkedAt: "2026-12-19T19:25:35.546Z",
  }]);
});

it("keeps the Tudor Rose happy hour separate from its new Friday meal", () => {
  const pub = branch("venue-uk-n479224008");
  expect(slotsForVisit(pub, "2027-01-10", "17:00", now)).toMatchObject([{ title: "Selected pints, spirits or house wine for £4" }]);
  expect(slotsForVisit(pub, "2027-01-10", "19:00", now)).toEqual([]);
  expect(offerSlots(pub, "2027-01-15", now)).toEqual([]);
  const friday = dayDealsForVisit(pub, "2027-01-15", now);
  expect(friday.map(({ title }) => title)).toEqual(["Friday chip shop meal and drink from £12.50", "Two cocktails for £13 or four shots for £12"]);
  expect(friday[0]?.source).toBe("https://tudorrose-twomills.com/explore/offers");
});

it("observes the Mitre Street closure and the first weekday back", () => {
  const pub = branch("venue-uk-w156734417");
  for (const date of ["2026-12-24", "2026-12-30", "2027-01-04", "2027-01-05", "2027-01-09"]) {
    expect(offerSlots(pub, date, now)).toEqual([]);
  }
  expect(slotsForVisit(pub, "2027-01-06", "12:00", now)).toMatchObject([{ title: "Premium G&T for £5" }]);
  expect(slotsForVisit(pub, "2027-01-06", "23:00", now)).toEqual([]);
});

it("keeps Exeter's overnight drink offers on their original nights and stops at excluded dates", () => {
  const pub = branch("venue-uk-n292916505");
  expect(slotsForVisit(pub, "2027-01-13", "04:29", now)).toMatchObject([{ title: "Tuesday shots, bombs and spirit doubles" }]);
  expect(slotsForVisit(pub, "2027-01-13", "04:30", now)).toEqual([]);
  expect(slotsForVisit(pub, "2026-12-24", "00:01", now)).toEqual([]);
  expect(offerSlots(pub, "2027-01-16", now)).toEqual([]);
  expect(dayDealsForVisit(pub, "2027-01-16", now)[0]?.terms).toContain("Ask whether the bundle is limited to those hours");
});
