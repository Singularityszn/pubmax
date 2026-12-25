import { describe, expect, it } from "vitest";

import { decideFriendsLaunchSocialAccess } from "@/lib/socialAccess";

describe("Social access policy", () => {
  it("requires sign-in before a Social account can open", () => {
    expect(decideFriendsLaunchSocialAccess({
      friendsLaunchEnabled: true,
      supabaseUserId: null,
      claimedHandle: null,
      ownershipState: null,
    })).toBe("sign_in_required");
  });
});
