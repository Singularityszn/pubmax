// The cover ROTATION's policy, on its own: the cap, the order, what a reading
// surface paints, and when it is allowed to move.
//
// Everything here is pure, so this file needs no bucket, no store and no DOM.
// The routes are walked in `profileCoverPhotosRoute.test.ts`.

import { describe, expect, it } from "vitest";

import { publicProfileFromRecord, type ProfileRecord } from "@/lib/profileStore";
import {
  nextCoverIndex,
  profileCoverRemoveLane,
} from "@/lib/profileCovers";

describe("which lane a field-level remove belongs in", () => {

  it("refuses on a read that could not answer, however many mirrors are held", () => {
    // THE DEFECT: a degraded read left the list empty, the owner was classified
    // mirror-only, the single-cover DELETE cleared `profiles.cover_*` alone,
    // every rotation row survived and the editor still reported success.
    for (const mirrorCount of [0, 1]) {
      expect(
        profileCoverRemoveLane({ status: "degraded", rotationCount: 0, mirrorCount }),
      ).toBe("unavailable");
    }
    expect(
      profileCoverRemoveLane({ status: "degraded", rotationCount: 2, mirrorCount: 1 }),
    ).toBe("unavailable");
  });
});

describe("when the rotation may run", () => {

  it("wraps round, and never leaves the list on junk input", () => {
    expect(nextCoverIndex(0, 3)).toBe(1);
    expect(nextCoverIndex(2, 3)).toBe(0);
    expect(nextCoverIndex(0, 0)).toBe(0);
    expect(nextCoverIndex(-4, 3)).toBe(0);
  });
});

// The rotation crosses the wire through the ONE shared projection. A second
// copy of the field list is what dropped a founding member's number off an
// image write once already, so the list joins that copy rather than a new one.
describe("the public projection", () => {
  const PROFILE_ID = "44444444-4444-4444-8444-444444444444";
  const GENERATION = "55555555-5555-4555-8555-555555555555";

  const record: ProfileRecord = {
    id: PROFILE_ID,
    handle: "alice",
    userId: "user-alice",
    displayName: "Alice Fennimore",
    foundingMemberNumber: 7,
    coverObjectKey: `covers/${PROFILE_ID}/${GENERATION}/cover.jpg`,
    coverGeneration: GENERATION,
    coverModerationState: "approved",
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
  };

  it("keeps every internal key out of the projection", () => {
    const projected = publicProfileFromRecord(record, { coverUrls: ["/a"] })!;
    const raw = JSON.stringify(projected);
    expect(raw).not.toContain("covers/");
    expect(raw).not.toContain("coverObjectKey");
    expect(raw).not.toContain("coverModerationState");
    expect(raw).not.toContain("userId");
  });
});
