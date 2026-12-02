import { describe, expect, it } from "vitest";

import { dealDigestNote } from "@/lib/dealsDigest";

describe("dealDigestNote", () => {
  it("discloses the real venue count for a multi-venue group", () => {
    expect(dealDigestNote(12)).toBe("Same deal at 12 pubs");
    expect(dealDigestNote(2)).toBe("Same deal at 2 pubs");
  });

  it("says nothing for a single venue or a nonsense count", () => {
    expect(dealDigestNote(1)).toBeNull();
    expect(dealDigestNote(0)).toBeNull();
    expect(dealDigestNote(Number.NaN)).toBeNull();
  });

  it("carries no em dash or banned marketing register", () => {
    const note = dealDigestNote(9) ?? "";
    expect(note.includes("—")).toBe(false);
    expect(note.includes("!")).toBe(false);
  });
});
