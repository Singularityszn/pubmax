import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetMemoryRatings,
  isRatingKind,
  memoryRatingsStore,
} from "@/lib/ratingsStore";
import type { RatingValue } from "@/lib/ratings";
import { __resetMemoryIdentityHandles, memoryIdentityHandleStore } from "@/lib/identityHandleStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";

// Memory-store contract coverage: upsert semantics and batch summaries.
// Supabase env cleared per convention so ratingsStore() deterministically
// selects the in-memory backend.
beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryRatings();
  __resetMemoryIdentityHandles();
  __resetMemoryProfiles();
});

async function cast(ref: string, handle: string, rating: RatingValue, kind: "drink" | "venue" = "venue") {
  return memoryRatingsStore.rate({ kind, ref, handle, rating });
}

describe("isRatingKind", () => {
  it("accepts only the two kinds", () => {
    expect(isRatingKind("drink")).toBe(true);
    expect(isRatingKind("venue")).toBe(true);
    expect(isRatingKind("pub")).toBe(false);
    expect(isRatingKind(undefined)).toBe(false);
  });
});

describe("memory store — rate() upsert semantics", () => {
  it("counts each pub rating once across a handle rename", async () => {
    expect((await memoryIdentityHandleStore.claim("owner", "old_reviewer")).ok).toBe(true);
    await cast("pub-a", "old_reviewer", 4);
    expect((await memoryIdentityHandleStore.rename("owner", "new_reviewer")).ok).toBe(true);
    await cast("pub-a", "new_reviewer", 5);
    await cast("pub-b", "new_reviewer", 4);
    await cast("drink-a", "new_reviewer", 4, "drink");
    expect(await memoryRatingsStore.countPubReviews("new_reviewer")).toBe(2);
    expect(await memoryRatingsStore.countPubReviews("someone_else")).toBe(0);
  });

  it("counts an old and current venue id as one pub rating", async () => {
    await cast("venue-7dqmn6", "review_owner", 4);
    await cast("venue-cnzol4", "review_owner", 5);
    expect(await memoryRatingsStore.countPubReviews("review_owner")).toBe(1);
  });
});
