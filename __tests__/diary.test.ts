import { describe, expect, it } from "vitest";

import {
  MAX_DIARY_REVIEW,
  longestDiaryVisitStreak,
  validateDiaryEntryCreate,
  validateDiaryEntryEdit,
} from "@/lib/diary";

const NOW = new Date("2026-10-06T12:00:00Z");
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function create(overrides: Record<string, unknown> = {}) {
  return validateDiaryEntryCreate(
    {
      ownerUserId: OWNER,
      venueId: "venue-dove",
      venueName: "The Dove",
      visitedOn: "2026-10-04",
      rating: 4.5,
      review: "Back room was calm.",
      ...overrides,
    },
    NOW,
  );
}

describe("longestDiaryVisitStreak", () => {
  const streak = (...days: string[]) => longestDiaryVisitStreak(
    days.map((visitedOn) => ({ visitedOn })), "2026-12-01",
  );

  it("counts consecutive London calendar weeks, including repeats at one pub", () => {
    expect(streak("2025-12-31", "2026-01-12", "2026-01-05", "2026-01-10", "2026-01-05")).toEqual({
      weeks: 3, firstVisit: "2025-12-31", lastVisit: "2026-01-12",
    });
  });

  it("breaks at a missing week and chooses the more recent of two equal runs", () => {
    expect(streak("2026-03-22", "2026-03-23", "2026-10-25", "2026-10-26", "2026-10-28")).toEqual({
      weeks: 2, firstVisit: "2026-10-25", lastVisit: "2026-10-28",
    });
  });
});

describe("validateDiaryEntryCreate", () => {
  it("accepts a rated visit and keeps it private", () => {
    const result = create();
    expect(result).toEqual({
      ok: true,
      value: {
        ownerUserId: OWNER,
        venueId: "venue-dove",
        venueName: "The Dove",
        visitedOn: "2026-10-04",
        rating: 4.5,
        review: "Back room was calm.",
        usualDrink: "",
        withNames: "",
        visibility: "private",
      },
    });
  });

  it("refuses a review over the cap and any visibility but private", () => {
    expect(create({ review: "x".repeat(MAX_DIARY_REVIEW + 1) }).ok).toBe(false);
    expect(create({ review: "x".repeat(MAX_DIARY_REVIEW) }).ok).toBe(true);
    expect(create({ visibility: "public" }).ok).toBe(false);
    expect(create({ visibility: "friends" }).ok).toBe(false);
    expect(create({ visibility: "private" }).ok).toBe(true);
  });

  it("never accepts an owner from the body: only the ownerUserId argument counts", () => {
    const result = create({ owner: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    expect(result.ok && result.value.ownerUserId).toBe(OWNER);
  });
});

describe("validateDiaryEntryEdit", () => {
  it("accepts any one of the three things a person wrote", () => {
    expect(validateDiaryEntryEdit({ review: "  Better the second time. " }, NOW)).toEqual({
      ok: true,
      value: { review: "Better the second time." },
    });
    expect(validateDiaryEntryEdit({ rating: 3.5 }, NOW)).toEqual({ ok: true, value: { rating: 3.5 } });
    expect(validateDiaryEntryEdit({ visitedOn: "2026-10-04" }, NOW)).toEqual({
      ok: true,
      value: { visitedOn: "2026-10-04" },
    });
  });
});
