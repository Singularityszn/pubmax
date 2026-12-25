import { describe, expect, it } from "vitest";

import {
  MIN_VOTES_TO_SHOW,
  aggregateRatings,
  percentileFrame,
  type RatingRecord,
} from "@/lib/ratings";

// A fixed injected clock — lib/ratings.ts never calls Date.now() (repo rule).
const NOW = Date.parse("2026-07-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function votes(values: number[], createdAt = "2026-07-07T00:00:00.000Z"): RatingRecord[] {
  return values.map((rating) => ({ rating, createdAt }));
}

describe("aggregateRatings", () => {
  it("computes the plain mean and the exact Bayesian formula", () => {
    // 20 fives: average 5; bayesian = (10×3.5 + 100) / (10 + 20) = 4.5.
    const summary = aggregateRatings(votes(Array(20).fill(5)), { now: NOW });
    expect(summary.average).toBe(5);
    expect(summary.bayesian).toBe(4.5);
    expect(summary.count).toBe(20);
    expect(summary.shown).toBe(true);
  });

  it("hides under the vote floor and shows at exactly the floor", () => {
    const nine = aggregateRatings(votes(Array(MIN_VOTES_TO_SHOW - 1).fill(4)), { now: NOW });
    expect(nine.shown).toBe(false);
    expect(nine.average).toBe(4); // the value exists; only DISPLAY is gated
    const ten = aggregateRatings(votes(Array(MIN_VOTES_TO_SHOW).fill(4)), { now: NOW });
    expect(ten.shown).toBe(true);
  });

  it("recency window: only votes inside the trailing window count", () => {
    const recent = votes([5, 5], new Date(NOW - 2 * DAY_MS).toISOString());
    const stale = votes([1, 1, 1], new Date(NOW - 40 * DAY_MS).toISOString());
    const summary = aggregateRatings([...recent, ...stale], {
      now: NOW,
      recencyWindowDays: 30,
    });
    expect(summary.count).toBe(2);
    expect(summary.average).toBe(5);
  });
});

describe("percentileFrame", () => {
  it("frames the beaten share with 'Beats N%' copy", () => {
    const frame = percentileFrame(4.2, [3.0, 3.5, 4.0, 4.5]);
    expect(frame).toEqual({ percent: 75, label: "Beats 75% of rated pubs" });
  });

  it("null score or empty distribution → null (no fabricated standing)", () => {
    expect(percentileFrame(null, [1, 2, 3])).toBe(null);
    expect(percentileFrame(4, [])).toBe(null);
  });
});
