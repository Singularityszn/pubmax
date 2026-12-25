import { beforeEach, describe, expect, it } from "vitest";

import {
  __resetMemoryRatings,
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
});
