import { describe, expect, it } from "vitest";

import {
  decideFriendsLaunchSocialAccess,
} from "@/lib/socialAccess";
import {
  isSocialFriendsLaunchEnabled,
} from "@/lib/socialLaunch";

describe("friends-launch Social access policy", () => {
  it("keeps the launch flag off at preview", () => {
    expect(
      decideFriendsLaunchSocialAccess({
        friendsLaunchEnabled: false,
        supabaseUserId: "user-1",
        claimedHandle: "alice",
        ownershipState: "active",
      }),
    ).toBe("preview");
  });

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

describe("friends-launch flag parser", () => {
  it("keeps Social live unless an explicit zero rolls it back", () => {
    expect(isSocialFriendsLaunchEnabled("1")).toBe(true);
    expect(isSocialFriendsLaunchEnabled(undefined)).toBe(true);
    expect(isSocialFriendsLaunchEnabled("")).toBe(true);
    expect(isSocialFriendsLaunchEnabled("true")).toBe(true);
    expect(isSocialFriendsLaunchEnabled("0")).toBe(false);
  });
});

