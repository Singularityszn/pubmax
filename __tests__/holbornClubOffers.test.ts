import { expect, it } from "vitest";
import { dayDealsForVisit, offerSlots } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

it("keeps all ten Holborn pairs and bottles subject to the 8pm cutoff with no invented start", () => {
  const club = publishedOffers.filter((entry) => entry.venueId === "venue-uk-n9712566017");
  expect(club).toHaveLength(1);
  const offer = club[0]!;
  const now = Date.parse("2027-01-05T19:59:59Z");
  const items = dayDealsForVisit(offer, "2027-01-05", now);
  expect(items).toHaveLength(10);
  expect(items.find((deal) => deal.title?.includes("Camden Hells"))?.title).toContain("£6.30");
  expect(items.find((deal) => deal.title?.includes("Prosecco"))?.title).toContain("£30");
  expect(items.find((deal) => deal.title?.includes("£16"))?.terms).toContain("same");
  expect(offerSlots(offer, "2027-01-05", now)).toEqual([]);
  expect(dayDealsForVisit(offer, "2027-01-05", now + 1000)).toEqual([]);
  expect(dayDealsForVisit(offer, "2027-01-08", now)).toHaveLength(10);
  expect(dayDealsForVisit(offer, "2027-01-09", now)).toEqual([]);
  expect(dayDealsForVisit(offer, "2027-01-11", now)).toEqual([]);
  expect(dayDealsForVisit(offer, "2027-02-02", Date.parse("2027-02-02T15:00:00Z"))).toEqual([]);
  expect(publishedOffers.some((v) => v.venueId === "venue-uk-n331880875")).toBe(false);
});
