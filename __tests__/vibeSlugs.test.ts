import { describe, expect, it } from "vitest";

import { VIBE_SLUGS } from "@/lib/vibeChips";

// The seven ?vibe= share slugs are a LOCKED public contract (issue #438):
// stamped plan links already live in group chats, so a renamed slug breaks
// cards in the wild. lib/vibeChips.VIBE_SLUGS is the one canonical map, and the
// plan-card OG route reads its stamp label from it (an unknown slug renders the
// base card by design).

describe("vibe share slugs (locked public contract)", () => {
  it("pins the exact slug per chip id", () => {
    expect(VIBE_SLUGS).toEqual({
      bender: "on-a-bender",
      lit: "get-lit",
      quiet: "quiet-pint",
      cheeky: "cheeky-one-after-work",
      match: "match-on",
      quiz: "big-brain-energy",
      date: "date-night",
    });
  });
});
