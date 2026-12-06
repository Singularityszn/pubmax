import { describe, expect, it } from "vitest";

import {
  DIARY_EARLIEST_VISITED_ON,
  clampDiaryReviewInput,
  diaryReviewLength,
  MAX_DIARY_REVIEW,
  compareDiaryEntries,
  diaryVisitedOnLabel,
  longestDiaryVisitStreak,
  latestDiaryVisitedOn,
  resolveDiaryVisitedOn,
  validateDiaryEntryCreate,
  validateDiaryEntryEdit,
  type DiaryEntry,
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

  it("keeps the longest run when a later run is shorter", () => {
    expect(streak("2026-09-01", "2026-09-09", "2026-09-18", "2026-11-03", "2026-11-10")?.weeks).toBe(3);
  });

  it("omits a single week, impossible dates and visits in the future", () => {
    expect(streak()).toBeNull();
    expect(streak("2026-11-30", "2026-12-01", "2026-11-31", "", "2026-12-07")).toBeNull();
  });
});

describe("resolveDiaryVisitedOn", () => {
  it("defaults to today in London", () => {
    expect(resolveDiaryVisitedOn(undefined, NOW)).toBe("2026-10-06");
    expect(resolveDiaryVisitedOn("", NOW)).toBe("2026-10-06");
    expect(latestDiaryVisitedOn(NOW)).toBe("2026-10-06");
  });

  it("reads the London day, not the UTC day, just after midnight in summer", () => {
    expect(latestDiaryVisitedOn(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02");
  });

  it("accepts a real past day and today", () => {
    expect(resolveDiaryVisitedOn("2026-10-06", NOW)).toBe("2026-10-06");
    expect(resolveDiaryVisitedOn(" 2024-02-29 ", NOW)).toBe("2024-02-29");
  });

  it("refuses the future, a day before the floor and an impossible day", () => {
    expect(resolveDiaryVisitedOn("2026-10-07", NOW)).toBeNull();
    expect(resolveDiaryVisitedOn("1999-12-31", NOW)).toBeNull();
    expect(resolveDiaryVisitedOn(DIARY_EARLIEST_VISITED_ON, NOW)).toBe("2000-01-01");
    expect(resolveDiaryVisitedOn("2026-02-30", NOW)).toBeNull();
    expect(resolveDiaryVisitedOn("2026-10-04T10:00:00Z", NOW)).toBeNull();
    expect(resolveDiaryVisitedOn(20261004, NOW)).toBeNull();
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

  it("accepts a visit with no rating and no review", () => {
    const result = create({ rating: undefined, review: undefined });
    expect(result.ok && result.value.rating).toBeNull();
    expect(result.ok && result.value.review).toBe("");
  });

  it.each([1, 1.5, 2.5, 4.5, 5, "3.5"])("accepts the rating %s", (rating) => {
    const result = create({ rating });
    expect(result.ok && result.value.rating).toBe(Number(rating));
  });

  it.each([0, 0.5, 4.2, 5.5, 6, -1, "nope", Number.NaN])("refuses the rating %s", (rating) => {
    const result = create({ rating });
    expect(result).toEqual({
      ok: false,
      error: "Pick a rating from 1 to 5 stars, in half stars.",
    });
  });

  it("refuses a missing owner, venue or name", () => {
    expect(create({ ownerUserId: "" }).ok).toBe(false);
    expect(create({ ownerUserId: "   " }).ok).toBe(false);
    expect(create({ venueId: "" }).ok).toBe(false);
    expect(create({ venueName: "  " }).ok).toBe(false);
  });

  it("refuses a future day with a plain message", () => {
    const result = create({ visitedOn: "2026-10-07" });
    expect(result).toEqual({
      ok: false,
      error: "Pick the day you were there. It cannot be in the future.",
    });
  });

  it("refuses a review over the cap and any visibility but private", () => {
    expect(create({ review: "x".repeat(MAX_DIARY_REVIEW + 1) }).ok).toBe(false);
    expect(create({ review: "x".repeat(MAX_DIARY_REVIEW) }).ok).toBe(true);
    expect(create({ visibility: "public" }).ok).toBe(false);
    expect(create({ visibility: "friends" }).ok).toBe(false);
    expect(create({ visibility: "private" }).ok).toBe(true);
  });

  it.each([
    "Best Guinness in Soho!",
    "Hidden gem, great garden.",
    "Pint <3, Guinness >> the Crown",
    "Back room:\n  quiet,\tcalm.",
    "Cracking 🍺🍻 back room 👍🏽",
  ])(
    "stores the review %s exactly as written",
    (review) => {
      const result = create({ review });
      expect(result.ok && result.value.review).toBe(review);
    },
  );

  it("strips control characters and trims the ends of a review, nothing more", () => {
    const result = create({ review: "  Good\u0000 pint\r\nby the fire\u007F  " });
    expect(result.ok && result.value.review).toBe("Good pint\nby the fire");
  });

  it("strips C1 control characters such as U+0085 and keeps tab and newline", () => {
    const result = create({ review: "Good pint\u0085back room\u0080\u009F\tby the fire\n🍺" });
    expect(result.ok && result.value.review).toBe("Good pintback room\tby the fire\n🍺");
  });

  it("counts the review cap in characters, so emoji fit up to 280", () => {
    expect(create({ review: "🍺".repeat(MAX_DIARY_REVIEW) }).ok).toBe(true);
    expect(create({ review: "🍺".repeat(MAX_DIARY_REVIEW + 1) }).ok).toBe(false);
  });

  it("never accepts an owner from the body: only the ownerUserId argument counts", () => {
    const result = create({ owner: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" });
    expect(result.ok && result.value.ownerUserId).toBe(OWNER);
  });
});

describe("ordering and labels", () => {
  const base: Omit<DiaryEntry, "id" | "visitedOn" | "createdAt"> = {
    ownerUserId: OWNER,
    venueId: "v",
    venueName: "V",
    rating: null,
    review: "",
    usualDrink: "",
    withNames: "",
    visibility: "private",
  };

  it("sorts newest visit day first, then newest log, then id", () => {
    const rows: DiaryEntry[] = [
      { ...base, id: "a", visitedOn: "2026-10-01", createdAt: "2026-10-02T10:00:00Z" },
      { ...base, id: "b", visitedOn: "2026-10-04", createdAt: "2026-10-04T09:00:00Z" },
      { ...base, id: "c", visitedOn: "2026-10-04", createdAt: "2026-10-04T22:00:00Z" },
    ];
    expect([...rows].sort(compareDiaryEntries).map((row) => row.id)).toEqual(["c", "b", "a"]);
  });

  it("labels a London day as the calendar day it names", () => {
    expect(diaryVisitedOnLabel("2026-10-04")).toBe("Sun, 4 Oct 2026");
    expect(diaryVisitedOnLabel("not-a-day")).toBe("not-a-day");
  });
});

describe("review length is counted in code points", () => {
  it("counts an emoji once, as the server and the database do", () => {
    expect(diaryReviewLength("🍺")).toBe(1);
    expect(diaryReviewLength("a🍺b")).toBe(3);
    expect("🍺".length).toBe(2);
  });

  it("clamps typed input on a code point, never through a surrogate pair", () => {
    const typed = "🍺".repeat(MAX_DIARY_REVIEW + 20);
    const clamped = clampDiaryReviewInput(typed);
    expect(diaryReviewLength(clamped)).toBe(MAX_DIARY_REVIEW);
    expect(clamped).toBe("🍺".repeat(MAX_DIARY_REVIEW));
    expect(clampDiaryReviewInput("short")).toBe("short");
  });

  it("a clamped review always passes server validation", () => {
    const clamped = clampDiaryReviewInput("🍺".repeat(500));
    expect(create({ review: clamped }).ok).toBe(true);
    expect(create({ review: `${clamped}🍺` }).ok).toBe(false);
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

  it("clears the stars with null or an empty string and the words with an empty review", () => {
    expect(validateDiaryEntryEdit({ rating: null }, NOW)).toEqual({ ok: true, value: { rating: null } });
    expect(validateDiaryEntryEdit({ rating: "" }, NOW)).toEqual({ ok: true, value: { rating: null } });
    expect(validateDiaryEntryEdit({ review: "" }, NOW)).toEqual({ ok: true, value: { review: "" } });
  });

  it("refuses an empty correction rather than answering a no-op", () => {
    expect(validateDiaryEntryEdit({}, NOW)).toEqual({
      ok: false,
      error: "Change the day, the rating, the review or your usual.",
    });
  });

  it.each([
    ["a future day", { visitedOn: "2026-10-07" }],
    ["a blank day", { visitedOn: "" }],
    ["a day before the floor", { visitedOn: "1999-12-31" }],
    ["an off-scale rating", { rating: 4.2 }],
    ["a long review", { review: "x".repeat(MAX_DIARY_REVIEW + 1) }],
  ])("refuses %s", (_label, change) => {
    expect(validateDiaryEntryEdit(change, NOW).ok).toBe(false);
  });

  it("keeps the same review rules as logging one", () => {
    const text = "Pint <3, Guinness >> the Crown 🍺";
    expect(validateDiaryEntryEdit({ review: text }, NOW)).toEqual({ ok: true, value: { review: text } });
  });
});
