import { describe, expect, it } from "vitest";

import {
  isExpired,
  validateCheckInInput,
} from "@/lib/checkIn";

describe("validateCheckInInput", () => {
  it("honours an allowlisted 'area' visibility but falls back to friends for junk", () => {
    const areaVis = validateCheckInInput({ handle: "k", areaSlug: "camden", visibility: "area" });
    expect(areaVis.ok && areaVis.value.visibility).toBe("area");
    const junk = validateCheckInInput({ handle: "k", areaSlug: "camden", visibility: "public" });
    expect(junk.ok && junk.value.visibility).toBe("friends");
  });

  it("has no coordinate fields in the normalised shape (area-level only)", () => {
    const result = validateCheckInInput({ handle: "k", areaSlug: "camden" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.value)).toEqual(
      expect.not.arrayContaining(["lat", "lng", "latitude", "longitude", "coords"]),
    );
  });
});

describe("expiry", () => {
  it("treats a malformed expiry as expired (fail closed)", () => {
    expect(isExpired({ createdAt: "2026-07-18T19:00:00.000Z", expiresAt: "not-a-date" })).toBe(true);
  });
});
