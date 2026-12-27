import { expect, it } from "vitest";

import { untimedBranchOffers, untimedDealVenueIds } from "@/lib/branchSpecialOffers";
import { dayDealsForVisit, offerReviewEndsAt, offerSlotKey, offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";
import { musicHall, oculist } from "@/lib/ukBaseClubs";

const now = Date.parse("2026-12-27T08:00:00Z");
const schedule = () => publishedOffers.find((item) => item.venueId === oculist.id)!;

it("keeps two Music Hall totals with their quantities, with no guessed time or calendar slot", () => {
  expect(untimedDealVenueIds).toContain(musicHall.id);
  const offer = untimedBranchOffers(musicHall.id);
  expect(offer).toMatchObject({ source: musicHall.menu, checkedAt: "2026-12-27T03:36:42.245Z" });
  expect(offer?.deals).toHaveLength(2);
  expect(offer?.deals[0]?.title).toContain("£17");
  expect(offer?.deals[1]?.title).toContain("£29.50");
  expect(offer?.deals[1]?.terms).toContain("four");
  expect(publishedOffers.some((item) => item.venueId === musicHall.id)).toBe(false);
  expect(untimedBranchOffers(oculist.id)).toBeUndefined();
});

it("keeps Wednesday day-only and does not assume holiday hours", () => {
  const club = schedule();
  expect(club).toMatchObject({ name: "Oculist", address: oculist.address });
  expect(offerSlots(club, "2027-01-06", now)).toEqual([]);
  expect(dayDealsForVisit(club, "2027-01-06", now)).toMatchObject([{ title: "Two cocktails for £16" }]);
  for (const day of ["2026-12-31", "2027-01-01", "2027-01-02"]) {
    expect(offerSlots(club, day, now)).toEqual([]);
  }
});

it("uses Friday's overlapping published hours and keeps Friday cocktails off Saturday", () => {
  const club = schedule();
  expect(slotsForVisit(club, "2027-01-08", "19:59", now)).toEqual([]);
  const friday = slotsForVisit(club, "2027-01-08", "20:00", now);
  expect(friday).toHaveLength(1);
  expect(friday[0]?.terms).toContain("£16");
  expect(friday[0]?.terms).toContain("16:00");
  const saturday = slotsForVisit(club, "2027-01-09", "21:15", now);
  expect(saturday).toHaveLength(3);
  expect(new Set(saturday.map(offerSlotKey)).size).toBe(3);
  expect(saturday.every((item) => !item.pintDeal && !item.terms.includes("£16"))).toBe(true);
  expect(saturday.filter((item) => item.title.includes("Student"))).toHaveLength(1);
});

it("keeps the two student windows, quantities and overnight end times on UK time", () => {
  const club = schedule();
  const students = slotsForVisit(club, "2027-01-08", "01:59", now);
  expect(students).toHaveLength(1);
  expect(students[0]).toMatchObject({
    source: "https://www.oculist.pub/student-drinks-deals-brighton", checkedAt: "2026-12-27T03:36:16.320Z",
    start: "19:00", end: "02:00",
  });
  for (const term of ["£3", "£4", "£5", "£7", "£12"]) expect(students[0]?.terms).toContain(term);
  expect(slotsForVisit(club, "2027-01-08", "02:00", now)).toHaveLength(0);
  expect(slotsForVisit(club, "2027-01-10", "00:59", now)).toHaveLength(2);
  expect(slotsForVisit(club, "2027-01-10", "01:00", now)).toMatchObject([{ start: "21:00", end: "03:00" }]);
  expect(slotsForVisit(club, "2027-01-10", "03:00", now)).toHaveLength(0);
  const expires = offerReviewEndsAt(Date.parse(club.checkedAt));
  expect(offerSlots(club, "2027-01-29", expires)).toHaveLength(0);
  expect(dayDealsForVisit(club, "2027-01-27", expires)).toHaveLength(0);
});
