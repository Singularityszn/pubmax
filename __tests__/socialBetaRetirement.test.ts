import { describe, expect, it, vi } from "vitest";

import {
  resolveSocialAccess,
  type SocialAccessServerDependencies,
} from "@/lib/socialAccessServer";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
} from "@/lib/socialLaunch";

const USER_ID = "44444444-4444-4444-8444-444444444444";

function dependencies(
  overrides: Partial<SocialAccessServerDependencies> = {},
): SocialAccessServerDependencies {
  return {
    friendsLaunchEnabled: true,
    verifySupabaseSession: async () => ({
      status: "verified" as const,
      userId: USER_ID,
    }),
    readFriendsLaunchAccess: async () => ({
      account: {
        id: "account-1",
        ownershipState: "active" as const,
      },
      profile: { id: "profile-1", handle: "alice" },
      dateOfBirth: "1990-01-01",
    }),
    ...overrides,
  };
}

describe("retired Social beta access boundary", () => {
  it("keeps Supabase verified access and explicit emergency rollback", async () => {
    expect(isSocialFriendsLaunchEnabled(undefined)).toBe(true);
    expect(isSocialFriendsLaunchEnabled("1")).toBe(true);
    expect(isSocialFriendsLaunchEnabled("0")).toBe(false);

    const verify = vi.fn(async () => ({
      status: "verified" as const,
      userId: USER_ID,
    }));
    const read = vi.fn(async () => ({
      account: {
        id: "account-1",
        ownershipState: "active" as const,
      },
      profile: { id: "profile-1", handle: "alice" },
      dateOfBirth: "1990-01-01",
    }));
    await expect(
      resolveSocialAccess(undefined, dependencies({
        verifySupabaseSession: verify,
        readFriendsLaunchAccess: read,
      })),
    ).resolves.toEqual({
      available: true,
      state: "verified",
      actor: {
        accountId: "account-1",
        profileId: "profile-1",
        handle: "alice",
      },
    });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith(USER_ID);

    const rollbackVerify = vi.fn(async () => ({
      status: "verified" as const,
      userId: USER_ID,
    }));
    await expect(
      resolveSocialAccess(
        undefined,
        dependencies({ friendsLaunchEnabled: false, verifySupabaseSession: rollbackVerify }),
      ),
    ).resolves.toEqual({ available: true, state: "preview" });
    expect(rollbackVerify).not.toHaveBeenCalled();
  });

  it("reads enabled and disabled launch values through default dependencies", async () => {
    const originalValue = process.env[SOCIAL_FRIENDS_LAUNCH_ENV];
    try {
      process.env[SOCIAL_FRIENDS_LAUNCH_ENV] = "1";
      await expect(resolveSocialAccess()).resolves.toEqual({
        available: true,
        state: "sign_in_required",
      });

      process.env[SOCIAL_FRIENDS_LAUNCH_ENV] = "0";
      await expect(resolveSocialAccess()).resolves.toEqual({
        available: true,
        state: "preview",
      });
    } finally {
      if (originalValue === undefined) delete process.env[SOCIAL_FRIENDS_LAUNCH_ENV];
      else process.env[SOCIAL_FRIENDS_LAUNCH_ENV] = originalValue;
    }
  });
});
