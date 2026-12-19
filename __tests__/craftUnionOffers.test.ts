import { expect, it } from "vitest";

import data from "@/data/craft_union_offers.json";
import { publishedOffers } from "@/lib/publishedOffers";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";

it("keeps the unconfirmed offers separate from scheduled venues and tied to a single branch", () => {
  const timed = new Set(publishedOffers.map((pub) => pub.venueId));
  const entries = Object.entries(data.branches);
  expect(entries).toHaveLength(312);
  expect(new Set(entries.map(([, branch]) => branch.slug)).size).toBe(entries.length);
  let count = 0;
  for (const [id, branch] of entries) {
    expect(timed.has(id) || isVerifiedClosedVenue(id)).toBe(false);
    expect(branch.slug).toMatch(/^[a-z0-9-]+$/);
    expect(Number.isFinite(Date.parse(branch.checkedAt))).toBe(true);
    const patterns = branch.offers.map((index) => data.variants[index]?.pattern);
    expect(patterns.length).toBeGreaterThan(0);
    expect(new Set(patterns).size).toBe(patterns.length);
    for (const pattern of patterns) expect(pattern).toMatch(/^[a-z0-9-]+$/);
    count += patterns.length;
  }
  expect(count).toBe(1088);
  for (const offer of data.variants) {
    expect(offer.title).toContain("£");
    expect(offer.title + offer.terms).not.toMatch(/\b(?:pint|all day|today|on now|tonight)\b/i);
    if (offer.pattern === "double-up") expect(offer.title).toMatch(/extra.*extra/);
  }
});
