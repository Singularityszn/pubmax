import { describe, expect, it } from "vitest";

import {
  decideFriendsLaunchSocialAccess,
} from "@/lib/socialAccess";

describe("friends-launch Social access policy", () => {
  it("requires a Supabase session when the launch flag is on", () => {
    expect(
      decideFriendsLaunchSocialAccess({
        friendsLaunchEnabled: true,
        supabaseUserId: null,
        claimedHandle: null,
        ownershipState: null,
      }),
    ).toBe("sign_in_required");
  });

  it("keeps suspended accounts closed", () => {
    expect(
      decideFriendsLaunchSocialAccess({
        friendsLaunchEnabled: true,
        supabaseUserId: "user-1",
        claimedHandle: "alice",
        ownershipState: "suspended",
      }),
    ).toBe("suspended");
  });
});
