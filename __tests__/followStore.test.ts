import { describe, expect, it } from "vitest";

import { isSelfFollow } from "@/lib/followStore";

describe("isSelfFollow — normalized self-follow guard", () => {
  it("flags a handle following itself, even across surface differences", () => {
    expect(isSelfFollow("ken", "ken")).toBe(true);
    // Normalization: leading @, case, and junk chars collapse to one identity.
    expect(isSelfFollow("@Ken", "ken")).toBe(true);
    expect(isSelfFollow("KEN!!", "ken")).toBe(true);
  });

  it("does not flag two distinct handles", () => {
    expect(isSelfFollow("ken", "sam")).toBe(false);
  });

  it("does not flag when a handle normalizes to empty (nothing to self-follow)", () => {
    // Both collapse to "" — but an empty identity is not a real self-follow.
    expect(isSelfFollow("", "")).toBe(false);
    expect(isSelfFollow("@@@", "!!!")).toBe(false);
  });
});
