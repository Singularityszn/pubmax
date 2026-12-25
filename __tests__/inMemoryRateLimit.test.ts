import { beforeEach, describe, expect, it } from "vitest";

import { __resetPintDrops, isRateLimited } from "@/lib/pintDrops";

// LIB-S3: the in-memory fallback compares before it records, so a refused hit
// costs no stamp. A key flooded through one window gets its full budget back
// one window after its admitted hits, not one window after the flood stops.

beforeEach(() => {
  __resetPintDrops();
});

describe("in-memory rate limit", () => {
  it("refuses past the limit inside one window", () => {
    const verdicts = Array.from({ length: 5 }, (_, i) => isRateLimited("k", 1_000 + i, 3, 60_000));
    expect(verdicts).toEqual([false, false, false, true, true]);
  });
});
