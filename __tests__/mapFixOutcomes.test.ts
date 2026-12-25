// @vitest-environment jsdom

import { beforeEach, describe, expect, it } from "vitest";

import {
  markMapFixesSeen,
  readMapFixOutcomes,
  readMapFixSeenAt,
  mapFixOutcomesFrom,
  unseenMapFixCount,
} from "@/lib/mapFixOutcomes";

const NOW = Date.parse("2026-11-12T20:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

function daysAgo(days: number): string {
  return new Date(NOW - days * DAY).toISOString();
}

describe("mapFixOutcomesFrom", () => {
  it("tells the reporter only about an accepted pub and a fixed note", () => {
    const outcomes = mapFixOutcomesFrom(
      [
        { id: "s1", name: "The Missing Crown", status: "accepted", reviewedAt: daysAgo(1) },
        { id: "s2", name: "Declined Arms", status: "declined", reviewedAt: daysAgo(1) },
        { id: "s3", name: "Already Here", status: "duplicate", reviewedAt: daysAgo(1) },
        { id: "s4", name: "Still Waiting", status: "pending", reviewedAt: null },
      ],
      [
        { id: "c1", venueId: "venue-crown", status: "resolved", resolvedAt: daysAgo(2) },
        { id: "c2", venueId: "venue-crown", status: "dismissed", resolvedAt: daysAgo(2) },
        { id: "c3", venueId: "venue-crown", status: "open", resolvedAt: null },
      ],
      new Map([["venue-crown", "The Crown"]]),
      NOW,
    );

    expect(outcomes).toEqual([
      { id: "pub:s1", kind: "pub_accepted", pubName: "The Missing Crown", venueId: null, decidedAt: daysAgo(1) },
      { id: "fix:c1", kind: "fact_fixed", pubName: "The Crown", venueId: "venue-crown", decidedAt: daysAgo(2) },
    ]);
  });

  it("counts each report once while keeping different report kinds distinct", () => {
    const submission = { id: "same", name: "Crown", status: "accepted", reviewedAt: daysAgo(1) };
    const correction = { id: "same", venueId: "crown", status: "resolved", resolvedAt: daysAgo(2) };
    const outcomes = mapFixOutcomesFrom(
      [submission, submission], [correction, correction], new Map(), NOW,
    );
    expect(outcomes.map((outcome) => outcome.id)).toEqual(["pub:same", "fix:same"]);
    expect(unseenMapFixCount(outcomes, null)).toBe(2);
    const read = readMapFixOutcomes([...outcomes, ...outcomes], true);
    expect(read).toEqual({ outcomes, complete: true });
    expect(unseenMapFixCount(read.outcomes, null)).toBe(2);
  });
});

describe("map fix acknowledgement", () => {
  beforeEach(() => localStorage.clear());

  const history = Array.from({ length: 20 }, (_, index) => ({
    id: `pub:old-${index}`, kind: "pub_accepted" as const, pubName: "Crown", venueId: null, decidedAt: daysAgo(index + 2),
  }));

  it("keeps hidden unread decisions unread until they are shown", () => {
    const read = { outcomes: history, complete: true };
    markMapFixesSeen("reporter", read, 10);
    expect(readMapFixSeenAt("reporter")).toBeNull();
    markMapFixesSeen("reporter", read, 20);
    expect(unseenMapFixCount(history, readMapFixSeenAt("reporter"))).toBe(0);
  });
});
