import { expect, it } from "vitest";

import { offerSlots, slotsForVisit } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

it("keeps The Roxy's two mocktails together and applies only the shared happy hours", () => {
  const offers = publishedOffers.filter((row) => row.venueId === "venue-uk-n2993795433");
  expect(offers).toHaveLength(1);
  const offer = offers[0]!;
  const now = Date.parse("2026-12-27T08:00:00Z");
  expect(offer).toMatchObject({ name: "The Roxy", source: "https://www.theroxy.co.uk/happy" });
  expect(offer.title).toContain("£7.70");
  expect(offer.terms).toMatch(/theatre|events/i);
  expect(offer.terms).not.toContain("£");
  for (const day of ["2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08", "2027-01-09"]) {
    const end = day === "2027-01-09" ? "22:30" : "21:30";
    expect(slotsForVisit(offer, day, "16:59", now)).toEqual([]);
    expect(slotsForVisit(offer, day, "17:00", now)).toMatchObject([{ start: "17:00", end }]);
    expect(slotsForVisit(offer, day, end, now)).toEqual([]);
  }
  for (const day of ["2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"]) {
    expect(offerSlots(offer, day, now)).toEqual([]);
  }
  expect(offerSlots(offer, "2027-02-02", Date.parse("2027-02-01T12:30:00Z"))).toEqual([]);
});
