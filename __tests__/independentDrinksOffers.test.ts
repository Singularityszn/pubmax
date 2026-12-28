import { it, expect } from "vitest";
import { untimedBranchOffers } from "@/lib/branchSpecialOffers";
import { dayDealsForVisit, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const now = Date.parse("2026-12-27T07:00:00Z");

function read(id: string) {
  const branch = publishedOffers.filter((item) => item.venueId === id);
  expect(branch, id).toHaveLength(1);
  return branch[0]!;
}

it("keeps the two Hull offers and the two Wirral breakfasts separately selectable", () => {
  for (const [id, day] of [["venue-uk-w303492216", "2027-01-06"], ["venue-uk-w1180493138", "2027-01-09"]] as const) {
    const pub = read(id);
    const slots = offerSlots(pub, day, now);
    expect(slots).toHaveLength(2);
    expect(new Set(slots.map(offerSlotKey)).size).toBe(2);
    expect(slots.every((offer) => !offer.pintDeal)).toBe(true);
    expect(dayDealsForVisit(pub, day, now)).toEqual([]);
  }
  expect(offerSlots(read("venue-uk-w303492216"), "2027-01-09", now)).toEqual([]);
});

it("shows the agreed Manchester prices and a December-only happy hour in Totnes", () => {
  const federico = read("venue-uk-n9604226192");
  const [offer] = slotsForVisit(federico, "2027-01-05", "18:29", now);
  expect(offer?.terms).toMatch(/£9.*£10/);
  expect(offer?.terms).not.toMatch(/schooner|wine of the week/i);
  expect(slotsForVisit(federico, "2027-01-05", "18:30", now)).toEqual([]);
  const bistro = read("venue-uk-n519269721");
  expect(slotsForVisit(bistro, "2026-12-29", "16:00", now)).toMatchObject([{ title: "20% off all drinks" }]);
  for (const day of ["2026-12-28", "2026-12-31", "2027-01-02"]) {
    expect(offerSlots(bistro, day, now)).toEqual([]);
  }
});

it("never gives unconfirmed hours to the Welsh pairs, Friday lunch or Monday singles", () => {
  for (const [id, count] of [["venue-uk-w313959613", 2], ["venue-uk-w889220025", 1], ["venue-1ayz3t0", 1]] as const) {
    const day = id === "venue-1ayz3t0" ? "2027-01-04" : "2027-01-08";
    const pub = read(id);
    expect(dayDealsForVisit(pub, day, now)).toHaveLength(count);
    expect(offerSlots(pub, day, now)).toEqual([]);
    expect(dayDealsForVisit(pub, day, Date.parse("2027-02-01"))).toEqual([]);
  }
  const terms = untimedBranchOffers("venue-uk-w313959613")?.deals;
  expect(terms).toHaveLength(2);
  expect(terms?.[1]?.title).toContain("extra");
  expect(untimedBranchOffers("venue-uk-n4513906045")?.deals[0]?.title).toBe("Four shots for £15");
  expect(untimedBranchOffers("venue-uk-w1050519609")?.deals[0]?.title).toContain("£7.50");
});

it("keeps booking and breakfast restrictions and the two existing happy hour windows", () => {
  const downe = read("venue-uk-n3952738643");
  expect(offerSlots(downe, "2027-01-05", now)).toEqual([]);
  expect(offerSlots(downe, "2027-01-06", now)).toMatchObject([{ start: "08:30", end: "09:30" }]);
  expect(downe.terms).toContain("£15");
  expect(downe.terms).toMatch(/book/i);
  expect(offerSlots(read("venue-uk-w1127740004"), "2027-01-06", now)).toMatchObject([{ start: "09:00", end: "12:00" }]);
  const bird = read("venue-uk-w1248826638");
  expect(bird.checkedAt).toBe("2026-12-27T04:35:05.739Z");
  expect(offerSlots(bird, "2026-12-29", now)).toEqual([]);
  expect(offerSlots(bird, "2027-01-06", now)).toMatchObject([{ end: "19:00" }]);
  expect(offerSlots(bird, "2027-01-09", now)).toMatchObject([{ end: "21:00" }]);
});
