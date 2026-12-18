import { describe, expect, it } from "vitest";

import { dealIsOn, parseDealSchedule } from "@/lib/dealSchedule";

import { dayDealChosen, dayDealKey, dayDealsForVisit, weeklyDeals, offerSlotKey, offerSlots, slotsForVisit, type PubOffer } from "@/lib/operatorOffers";

describe("deal schedules", () => {
  it("uses London time and excludes the end boundary", () => {
    const schedule = parseDealSchedule({ days: [1], start: "16:00", end: "19:00" });
    expect(schedule).not.toBeNull();
    expect(dealIsOn(schedule!, new Date("2026-06-01T15:00:00Z"))).toBe(true);
    expect(dealIsOn(schedule!, new Date("2026-06-01T18:00:00Z"))).toBe(false);
  });

  it("carries an overnight window into the following day", () => {
    const schedule = parseDealSchedule({ days: [5], start: "22:00", end: "01:00" });
    expect(schedule).not.toBeNull();
    expect(dealIsOn(schedule!, new Date("2026-11-21T00:30:00Z"))).toBe(true);
    expect(dealIsOn(schedule!, new Date("2026-11-21T01:00:00Z"))).toBe(false);
    expect(dealIsOn(schedule!, new Date("2026-11-22T00:30:00Z"))).toBe(false);
  });

  it("rejects incomplete or ambiguous schedules", () => {
    expect(parseDealSchedule({ days: [], start: "16:00", end: "19:00" })).toBeNull();
    expect(parseDealSchedule({ days: [1], start: "16:00", end: "16:00" })).toBeNull();
    expect(parseDealSchedule({ days: [7], start: "16:00", end: "19:00" })).toBeNull();
    expect(parseDealSchedule({ days: [1], start: "25:00", end: "19:00" })).toBeNull();
  });
});

describe("reported deal availability", () => {
  it("excludes expired deals from the sheet", async () => {
    const { dealIsVisible } = await import("@/lib/dealSchedule");
    expect(dealIsVisible({ endDate: "2026-11-19" }, new Date("2026-11-20T12:00:00Z"))).toBe(false);
    expect(dealIsVisible({ endDate: "2026-11-20" }, new Date("2026-11-20T12:00:00Z"))).toBe(true);
    expect(dealIsVisible({ endDate: null }, new Date("2026-11-20T12:00:00Z"))).toBe(true);
  });

  it("requires a recent report for a deal to count on now", async () => {
    const { dealAvailableNow } = await import("@/lib/dealSchedule");
    const schedule = { days: [5], start: "16:00", end: "19:00" };
    const now = new Date("2026-11-20T17:00:00Z");
    expect(dealAvailableNow({ schedule, endDate: null, reportedAt: "2026-10-21T17:00:00Z" }, now)).toBe(true);
    expect(dealAvailableNow({ schedule, endDate: null, reportedAt: "2026-10-21T16:59:59Z" }, now)).toBe(false);
    expect(dealAvailableNow({ schedule, endDate: "2099-11-20", reportedAt: "2026-01-01T12:00:00Z" }, now)).toBe(false);
    expect(dealAvailableNow({ schedule, endDate: "2026-11-20", reportedAt: "2026-11-19T12:00:00Z" }, now)).toBe(true);
    expect(dealAvailableNow({ schedule, endDate: "2026-11-19", reportedAt: "2026-11-20T12:00:00Z" }, now)).toBe(false);
  });
});

it("finds London midnight across clock changes", async () => {
  const { nextLondonMidnight } = await import("@/lib/dealSchedule");
  expect(new Date(nextLondonMidnight(Date.parse("2026-03-29T12:00:00Z"))).toISOString()).toBe("2026-03-29T23:00:00.000Z");
  expect(new Date(nextLondonMidnight(Date.parse("2026-10-25T12:00:00Z"))).toISOString()).toBe("2026-10-26T00:00:00.000Z");
});

const now = Date.parse("2026-12-17T12:00:00Z");
const dalston: PubOffer = {
  venueId: "test", name: "The Test", area: "Dalston", town: "London", address: "Test Road",
  lat: 51.5, lng: -0.1, checkedAt: "2026-12-17T05:51:00Z", source: "https://example.org",
  title: "Selected pints", terms: "While stocks last",
  windows: [{ days: [0], start: "18:00", end: "19:00" }, { days: [0], start: "22:00", end: "22:30" }],
  exceptions: { "2026-12-27": [] },
};

describe("operator offers", () => {
  it("keeps a limited offer inside its UK dates without hiding a regular offer", () => {
    const pub = { ...dalston, exceptions: {}, windows: [
      { days: [0], start: "12:00", end: "22:00", fromDate: "2026-12-27", throughDate: "2027-01-03" },
      { days: [0], start: "17:00", end: "21:00" },
    ] };
    for (const date of ["2026-12-20", "2027-01-10"]) {
      expect(slotsForVisit(pub, date, "18:00", now).map((s) => s.start)).toEqual(["17:00"]);
    }
    for (const date of ["2026-12-27", "2027-01-03"]) {
      expect(slotsForVisit(pub, date, "18:00", now)).toHaveLength(2);
      expect(slotsForVisit(pub, date, "22:00", now)).toEqual([]);
    }
  });

  it("keeps both daily windows and stops at closing time", () => {
    const slots = offerSlots(dalston, "2026-12-20", now);
    expect(slots.map(({ start, end }) => [start, end])).toEqual([["18:00", "19:00"], ["22:00", "22:30"]]);
    expect(slotsForVisit(dalston, "2026-12-20", "18:00", now)).toHaveLength(1);
    expect(slotsForVisit(dalston, "2026-12-20", "19:00", now)).toEqual([]);
    expect(offerSlots(dalston, "2026-12-20", Date.parse("2026-12-20T19:00Z"))).toHaveLength(1);
  });

  it("keys same-period deals by authored id under reorder and keeps untagged keys", () => {
    const meal = { days: [0], start: "18:00", end: "19:00", dealId: "Meal" };
    const club = { days: [0], start: "18:00", end: "19:00", dealId: "club" };
    const keys = (windows: PubOffer["windows"]) => Object.fromEntries(
      offerSlots({ ...dalston, windows }, "2026-12-20", now).map((slot) => [slot.dealId, offerSlotKey(slot)]));
    const [plain] = offerSlots(dalston, "2026-12-20", now);
    const period = plain!.startsAt + "-" + plain!.endsAt;
    expect(keys([meal, club])).toEqual({ meal: period + "-meal", club: period + "-club" });
    expect(keys([club, meal])).toEqual(keys([meal, club]));
    expect(offerSlotKey(plain!)).toBe(period);
    expect(plain).not.toHaveProperty("dealId");
  });

  it("excludes closures, conflicting dates, future evidence and expired listings", () => {
    expect(offerSlots(dalston, "2026-12-27", now)).toEqual([]);
    expect(offerSlots({ ...dalston, endDate: "2026-12-19" }, "2026-12-20", now)).toEqual([]);
    expect(offerSlots(dalston, "2026-12-20", now - 86400000)).toEqual([]);
    expect(offerSlots(dalston, "2027-01-17", now)).toEqual([]);
  });

  it("keeps a day-only deal out of timed results and respects exceptions", () => {
    const pub = { ...dalston, windows: [], dayDeals: [{ days: [0] }] };
    expect(slotsForVisit(pub, "2026-12-20", "18:00", now)).toEqual([]);
    expect(dayDealsForVisit(pub, "2026-12-20", now)).toHaveLength(1);
    expect(dayDealsForVisit(pub, "2026-12-21", now)).toEqual([]);
    expect(dayDealsForVisit(pub, "2026-12-27", now)).toEqual([]);
    expect(dayDealsForVisit(pub, "2027-01-17", now)).toEqual([]);
  });

  it("keeps a chosen weekday and honours a known cutoff without inferring a start", () => {
    const pub = { ...dalston, windows: [], dayDeals: [{ days: [1, 2, 3], until: "21:00" }] };
    const dates = ["2026-12-21", "2026-12-22", "2026-12-23"];
    expect(weeklyDeals(pub, dates, now, "2026-12-23").map((deal) => deal.date)).toEqual(["2026-12-23"]);
    expect(dayDealsForVisit(pub, dates[0]!, Date.parse("2026-12-21T21:00Z"))).toEqual([]);
  });

  it("links each day-only deal on its own day and keeps legacy date links", () => {
    const pub = { ...dalston, windows: [], dayDeals: [
      { days: [1, 3], title: "Cocktails" }, { days: [3], title: "Pizza and pint" },
    ] };
    const dates = ["2026-12-21", "2026-12-22", "2026-12-23"];
    const keys = dayDealsForVisit(pub, "2026-12-23", now).map(dayDealKey);
    expect(keys).toEqual(["2026-12-23:Cocktails", "2026-12-23:Pizza and pint"]);
    const pick = (chosen: string) => weeklyDeals(pub, dates, now, chosen)
      .filter((deal) => dayDealChosen(deal, chosen)).map((deal) => [deal.date, deal.title]);
    expect(pick(keys[1]!)).toEqual([["2026-12-23", "Pizza and pint"]]);
    expect(pick(keys[0]!)).toEqual([["2026-12-23", "Cocktails"]]);
    expect(weeklyDeals(pub, dates, now, keys[0]!).map((deal) => deal.title)).toEqual(["Cocktails", "Pizza and pint"]);
    expect(pick("2026-12-23")).toEqual([["2026-12-23", "Cocktails"], ["2026-12-23", "Pizza and pint"]]);
    expect(pick("2026-12-22:Cocktails")).toEqual([]);
  });

  it("stops overnight offers at UK midnight before expiry or a replacement day", () => {
    const friday = { ...dalston, checkedAt: "2026-07-01T08:00:00Z",
      windows: [{ days: [5], start: "22:00", end: "02:00" }] };
    const early = Date.parse("2026-07-02T10:00Z");
    const replacement = { days: [6], start: "12:00", end: "14:00" };
    for (const change of [{ endDate: "2026-07-03" }, { exceptions: { "2026-07-04": [] } },
      { exceptions: { "2026-07-04": [replacement] } }]) {
      const pub = { ...friday, ...change };
      expect(slotsForVisit(pub, "2026-07-03", "23:30", early)[0]).toMatchObject({
        end: "00:00", endsAt: Date.parse("2026-07-03T23:00Z"),
      });
      expect(slotsForVisit(pub, "2026-07-04", "00:00", early)).toEqual([]);
      expect(offerSlots(pub, "2026-07-03", Date.parse("2026-07-03T23:00Z"))).toEqual([]);
    }
  });

  it("uses UK summer time, including the end of an overnight offer", () => {
    const friday: PubOffer = { ...dalston, checkedAt: "2026-07-01T08:00:00Z",
      windows: [{ days: [5], start: "22:00", end: "01:00" }] };
    const [slot] = offerSlots(friday, "2026-07-03", Date.parse("2026-07-03T22:20Z"));
    const early = Date.parse("2026-07-02T10:00Z");
    expect(slotsForVisit(friday, "2026-07-03", "00:30", early)).toEqual([]);
    expect(slotsForVisit(friday, "2026-07-04", "00:30", early)).toEqual([slot]);
    expect(slotsForVisit(friday, "2026-07-04", "01:00", early)).toEqual([]);
    expect(slotsForVisit(friday, "2026-07-03", "22:00", slot!.startsAt + 60_000)).toEqual([]);
    expect(slot?.startsAt).toBe(Date.parse("2026-07-03T21:00Z"));
    expect(slot?.endsAt).toBe(Date.parse("2026-07-04T00:00Z"));
    expect(offerSlots(friday, "2026-07-03", slot!.endsAt)).toEqual([]);
  });
});
