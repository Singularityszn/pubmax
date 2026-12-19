import { describe, expect, it } from "vitest";
import { dayDealsForVisit, offerSlots, type PubOffer } from "@/lib/operatorOffers";
import { publishedOffers } from "@/lib/publishedOffers";

const parent = publishedOffers.find(p => p.venueId === "venue-uk-w159052524")!;
const separate = "2026-12-19T19:07:57.349Z";
const sample: PubOffer = {
  ...parent,
  windows: [
    { days: [0], start: "12:00", end: "13:00", title: "Original" },
    { days: [0], start: "14:00", end: "15:00", title: "Second", source: "https://example.org", checkedAt: separate },
  ],
  dayDeals: [
    { days: [0], title: "Original" },
    { days: [0], title: "Second", source: "https://example.org", checkedAt: separate },
  ],
};

describe("newly checked listings at a venue with older offers", () => {
  it("does not backdate either type of listing", () => {
    const before = Date.parse(separate) - 1;
    expect(offerSlots(sample, "2026-12-20", before).map(x => x.title)).toEqual(["Original"]);
    expect(dayDealsForVisit(sample, "2026-12-20", before).map(x => x.title)).toEqual(["Original"]);
    expect(offerSlots(sample, "2026-12-20", before + 1)).toHaveLength(2);
    expect(dayDealsForVisit(sample, "2026-12-20", before + 1)).toHaveLength(2);
  });
  it("keeps source dates and expires old prices independently", () => {
    const afterOldExpiry = Date.parse("2027-01-17T08:00Z");
    for (const rows of [offerSlots(sample, "2027-01-17", afterOldExpiry), dayDealsForVisit(sample, "2027-01-17", afterOldExpiry)]) {
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ title: "Second", source: "https://example.org", checkedAt: separate });
    }
    expect(offerSlots(sample, "2027-01-24", afterOldExpiry)).toEqual([]);
    expect(dayDealsForVisit(sample, "2027-01-24", afterOldExpiry)).toEqual([]);
  });
  it("respects parent cutoffs and explicit closures for every source", () => {
    const now = Date.parse("2026-12-20T08:00Z");
    for (const p of [{ ...sample, endDate: "2026-12-26" }, { ...sample, exceptions: { "2026-12-27": [] } }]) {
      expect(offerSlots(p, "2026-12-27", now)).toEqual([]);
      expect(dayDealsForVisit(p, "2026-12-27", now)).toEqual([]);
    }
  });
  it("keeps malformed override dates out of both lists", () => {
    const p = {
      ...sample,
      windows: sample.windows.map(w => ({ ...w, checkedAt: "invalid" })),
      dayDeals: sample.dayDeals!.map(d => ({ ...d, checkedAt: "invalid" })),
    };
    const now = Date.parse("2026-12-20T08:00Z");
    expect(offerSlots(p, "2026-12-20", now)).toEqual([]);
    expect(dayDealsForVisit(p, "2026-12-20", now)).toEqual([]);
  });
});

it("hides The Angel’s £3 pint at 6pm on Friday without inventing a booking time", () => {
  const branch = publishedOffers.find((pub) => pub.venueId === "venue-uk-n8010469260")!;
  const friday = "2027-01-08";
  const close = Date.parse(friday + "T18:00Z");
  expect(branch).toBeDefined();
  expect(offerSlots(branch, friday, close - 1)).toEqual([]);
  const offer = dayDealsForVisit(branch, friday, close - 1);
  expect(offer).toHaveLength(1);
  expect(offer[0]?.terms).toContain("6pm");
  expect(offer[0]?.title).toContain("£3");
  expect(dayDealsForVisit(branch, friday, close)).toEqual([]);
  expect(dayDealsForVisit(branch, "2026-12-25", Date.parse("2026-12-22T10:00Z"))).toEqual([]);
});
