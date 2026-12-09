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

  it("requires a claimed handle for a signed-in account", () => {
    const input = { friendsLaunchEnabled: true, supabaseUserId: "user-1", ownershipState: "active" as const };
    expect(decideFriendsLaunchSocialAccess({ ...input, claimedHandle: null })).toBe("onboarding_required");
    expect(decideFriendsLaunchSocialAccess({ ...input, claimedHandle: "alice" })).toBe("verified");
  });

  it("keeps explicit rollback mode at preview", () => {
    expect(decideFriendsLaunchSocialAccess({
      friendsLaunchEnabled: false,
      supabaseUserId: "user-1",
      claimedHandle: "alice",
      ownershipState: "active",
    })).toBe("preview");
  });
});
