import { describe, it, expect } from "vitest";

import { cheapestTonight, type TonightDrop } from "@/lib/leaderboard";
import { defined } from "@/__tests__/helpers/defined";

// A fixed "now" so "the last 24h" is deterministic. All fixtures date their
// createdAt relative to this instant via the ISO helper below.
const NOW = Date.parse("2026-07-06T22:00:00.000Z");
const HOUR = 60 * 60 * 1000;

// createdAt N hours before NOW, as an ISO string (the drop shape's format).
function hoursAgo(h: number): string {
  return new Date(NOW - h * HOUR).toISOString();
}

function d(over: Partial<TonightDrop> & { venueId: string }): TonightDrop {
  return { priceGbp: 5, createdAt: hoursAgo(1), ...over };
}

describe("cheapestTonight", () => {
  it("only ranks priced drops from the last 24h (injected now)", () => {
    const drops = [
      d({ venueId: "in-window", priceGbp: 4, createdAt: hoursAgo(2) }),
      d({ venueId: "too-old", priceGbp: 3, createdAt: hoursAgo(25) }),
      d({ venueId: "no-price", priceGbp: null, createdAt: hoursAgo(1) }),
      d({ venueId: "bad-date", priceGbp: 2, createdAt: "not-a-date" }),
    ];
    const result = cheapestTonight(drops, { now: NOW });
    expect(result.map((e) => e.venueId)).toEqual(["in-window"]);
  });

  it("ranks cheapest-first and assigns 1-based ranks", () => {
    const drops = [
      d({ venueId: "a", priceGbp: 6 }),
      d({ venueId: "b", priceGbp: 4 }),
      d({ venueId: "c", priceGbp: 5 }),
    ];
    const result = cheapestTonight(drops, { now: NOW });
    expect(result.map((e) => e.venueId)).toEqual(["b", "c", "a"]);
    expect(result.map((e) => e.rank)).toEqual([1, 2, 3]);
  });

  it("keeps one row per venue — the cheapest drop for that venue wins", () => {
    const drops = [
      d({ venueId: "dupe", priceGbp: 7, createdAt: hoursAgo(3) }),
      d({ venueId: "dupe", priceGbp: 3, createdAt: hoursAgo(1) }), // cheapest → wins
      d({ venueId: "dupe", priceGbp: 5, createdAt: hoursAgo(2) }),
      d({ venueId: "other", priceGbp: 6, createdAt: hoursAgo(1) }),
    ];
    const result = cheapestTonight(drops, { now: NOW });
    expect(result).toHaveLength(2);
    const dupe = result.find((e) => e.venueId === "dupe");
    expect(dupe?.priceGbp).toBe(3);
    // cheapest overall (3) leads
    expect(defined(result[0]).venueId).toBe("dupe");
  });

  it("keeps the badge with the winning report rather than another report at the pub", () => {
    const result = cheapestTonight([
      d({ venueId: "verified", handle: "accurate", verifiedContributor: true, priceGbp: 4 }),
      d({ venueId: "verified", handle: "other", priceGbp: 6 }),
      d({ venueId: "unverified", handle: "accurate", verifiedContributor: true, priceGbp: 6 }),
      d({ venueId: "unverified", handle: "other", priceGbp: 5 }),
      d({ venueId: "tie", handle: "accurate", verifiedContributor: true, createdAt: hoursAgo(1) }),
      d({ venueId: "tie", handle: "earlier", createdAt: hoursAgo(2) }),
    ], { now: NOW });

    expect(result.map(({ venueId, handle, verifiedContributor }) => ({ venueId, handle, verifiedContributor }))).toEqual([
      { venueId: "verified", handle: "accurate", verifiedContributor: true },
      { venueId: "tie", handle: "earlier", verifiedContributor: undefined },
      { venueId: "unverified", handle: "other", verifiedContributor: undefined },
    ]);
  });
});
