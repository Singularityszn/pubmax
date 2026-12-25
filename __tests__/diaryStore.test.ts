import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DiaryEntryFields } from "@/lib/diary";
import { __resetDiary, diaryStore } from "@/lib/diaryStore";

const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function fields(overrides: Partial<DiaryEntryFields> = {}): DiaryEntryFields {
  return {
    ownerUserId: ALICE,
    venueId: "venue-dove",
    venueName: "The Dove",
    visitedOn: "2026-10-04",
    rating: 4.5,
    review: "Back room was calm.",
    visibility: "private",
    ...overrides,
  };
}

beforeEach(() => __resetDiary());
afterEach(() => vi.restoreAllMocks());

describe("diary store (memory backend)", () => {
  it("selects the memory backend when Supabase is not configured", async () => {
    expect((await diaryStore().create(fields())).status).toBe("created");
    expect((await diaryStore().listForOwner(ALICE)).entries).toHaveLength(1);
  });
});
