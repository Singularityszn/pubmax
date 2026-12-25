import { describe, expect, it } from "vitest";

import { isReactionKey } from "@/lib/reactionsStore";

describe("REACTION_KEYS allowlist / isReactionKey — trust boundary", () => {

  it("rejects unknown / malformed reaction values", () => {
    expect(isReactionKey("nonsense")).toBe(false);
    expect(isReactionKey("Cheers")).toBe(false); // case-sensitive
    expect(isReactionKey("")).toBe(false);
    expect(isReactionKey(null)).toBe(false);
    expect(isReactionKey(undefined)).toBe(false);
    expect(isReactionKey(42)).toBe(false);
    expect(isReactionKey({})).toBe(false);
  });
});
