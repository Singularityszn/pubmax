import { describe, expect, it } from "vitest";

import {
  mergeProfileCoverQueue,
  profileCoverFromAvatar,
} from "@/app/admin/AdminClient";

describe("admin profile cover queue", () => {
  it("keeps a real rotation identity and leaves mirror-only covers without one", () => {
    const avatar = { handle: "mirror", profileId: "profile-1", generation: "generation-1", moderationState: "approved", reportCount: 1 };
    const rotation = { ...profileCoverFromAvatar(avatar), id: "rotation-1", rotationOnly: false };
    expect(mergeProfileCoverQueue([avatar], [rotation])).toEqual([{ ...rotation, coverId: "rotation-1" }]);
    expect(mergeProfileCoverQueue([avatar], [])[0]).not.toHaveProperty("coverId");
    expect(mergeProfileCoverQueue([avatar], [{ ...rotation, generation: "generation-2" }])).toHaveLength(2);
  });
});
