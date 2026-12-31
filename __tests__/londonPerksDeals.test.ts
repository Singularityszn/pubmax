import { expect, it } from "vitest";
import { mapDrinkDeals } from "@/lib/mapDrinkDeals";
import { matchesOfferFilter, offerFacts } from "@/lib/offerFacts";
import { dayDealsForVisit, offerSlotKey, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { offerPacks } from "@/lib/publishedOfferPacks";

const now = Date.parse("2026-12-31T18:00:00Z");
const monday = "2027-01-04";
const byId = (id: string) => publishedOffers.find((pub) => pub.venueId === id)!;
const perks = (id: string, date: string, time: string) =>
  slotsForVisit(byId(id), date, time, now).filter((slot) => slot.source.endsWith("/portobello-perks/"));

it.each([
  ["venue-fo6wxd", "catfordtavern.com", "11:59", "12:00"],
  ["venue-1dqfi1i", "sylvanpost.co.uk", "15:59", "16:00"],
])("uses the operator hours and app condition at %s", (id, host, before, start) => {
  const pub = byId(id);
  expect(pub).toBeDefined();
  for (const date of ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"]) {
    expect(perks(id, date, before)).toEqual([]);
    expect(perks(id, date, start)).toMatchObject([{
      title: "£5 Perks pints, wine or gin and tonic", start, end: "19:00", pintDeal: true,
      source: "https://" + host + "/portobello-perks/",
    }]);
    const [slot] = perks(id, date, "18:59");
    expect(slot?.terms).toContain("Portobello Perks app");
    expect(slot?.terms).toContain("check in and scan at the till");
    expect(slot?.terms).toContain("Portobello Pilsner, Off Peak IPA, Pravha or Aspall");
    expect(slot?.terms).toContain("a selected glass of wine or a single Gordon’s gin and tonic");
    expect(perks(id, date, "19:00")).toEqual([]);
  }
  for (const date of ["2027-01-01", "2027-01-02", "2027-01-03", "2027-02-01"]) {
    expect(perks(id, date, "17:30")).toEqual([]);
  }
  const pack = offerPacks().find((item) => item[id])?.[id];
  expect(pack?.pub).toEqual(pub);
  const live = (time: string) => mapDrinkDeals([pub], Date.parse(monday + "T" + time + ":00Z")).live;
  expect(live(before)).toEqual([]);
  expect(live(start).some((slot) => slot.title.startsWith("£5 Perks"))).toBe(true);
  expect(live("19:00")).toEqual([]);
});

it("preserves the Catford happy hour and its source when the app price overlaps", () => {
  const id = "venue-fo6wxd";
  const slots = slotsForVisit(byId(id), monday, "16:30", now);
  expect(slots).toHaveLength(2);
  expect(new Set(slots.map(offerSlotKey)).size).toBe(2);
  const old = slots.find((slot) => slot.source.includes("pubwatchuk.co.uk"));
  expect(old).toMatchObject({ start: "16:00", end: "19:00", title: "Happy hour · selected pints for £4.95" });
  expect(old?.pub.checkedAt).toBe("2026-12-28T22:57:50.672Z");
  expect(perks(id, monday, "16:30")[0]?.checkedAt).toBe("2026-12-31T17:31:59.611Z");
  expect(slotsForVisit(byId(id), "2027-01-28", "17:00", now)).toMatchObject([{ start: "12:00" }]);
});

it("uses the Woodman closing time only where the pub promises the offer until closing", () => {
  const pub = byId("venue-1wtqjvr");
  expect(pub).toBeDefined();
  expect(slotsForVisit(pub, monday, "16:59", now)).toEqual([]);
  for (const time of ["17:00", "22:59"]) {
    expect(slotsForVisit(pub, monday, time, now)).toMatchObject([{
      pintDeal: true, title: "£4 selected pints and half-price house wine", end: "23:00",
    }]);
  }
  expect(slotsForVisit(pub, monday, "23:00", now)).toEqual([]);
  expect(dayDealsForVisit(pub, "2027-01-06", now)[0]?.title).toContain("two large house wines");
  expect(dayDealsForVisit(pub, "2027-01-09", now)[0]).toMatchObject({
    title: "Two cocktails for £12", terms: expect.stringContaining("from 5pm"),
  });
  expect(slotsForVisit(pub, "2027-01-09", "18:00", now)).toEqual([]);
});

it("shows the Tavern on the Hill can with its Thursday meal and leaves the pint schedule alone", () => {
  const pub = byId("venue-1l88ur9");
  const thursday = dayDealsForVisit(pub, "2027-01-07", now);
  expect(thursday.filter(deal => matchesOfferFilter(deal, "meal"))).toMatchObject([{
    title: "Burger, fries and a canned drink for £16.50", terms: expect.stringContaining("East London Brewing can"),
  }]);
  expect(offerFacts(thursday[0]!).total).toBe(1650);
  expect(slotsForVisit(pub, "2027-01-07", "17:30", now)).toMatchObject([{ title: "£6 Tommy’s margaritas" }]);
  expect(dayDealsForVisit(pub, monday, now)).toMatchObject([{ title: "Local Legends get 30% off food and drinks" }]);
  expect(slotsForVisit(pub, monday, "17:30", now)).toMatchObject([{ title: "£5 East London Brewing pints" }]);
});
