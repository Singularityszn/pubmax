import { beforeEach, describe, expect, it, vi } from "vitest";

// CONTRIBUTING ASKS NO AGE QUESTION (captain: "People don't have to confirm
// their age"). The gate asks for a verified session and a claimed handle, and
// only opt-in dating keeps the 18+ declaration. An account with no age answer
// and an account whose stored date of birth says under 18 both contribute.

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", () => ({
  verifyCallerAuth: async () =>
    authState.userId
      ? {
          status: "verified" as const,
          identity: { id: authState.userId, email: null, createdAt: null },
        }
      : { status: "absent" as const },
}));

vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
  };
});

import {
  CONTRIBUTION_HANDLE_REFUSAL,
  resolveContributionIdentity,
} from "@/lib/contributionIdentity.server";
import {
  __resetMemoryIdentityHandles,
  memoryIdentityHandleStore,
} from "@/lib/identityHandleStore";
import {
  __resetMemoryPrivateIdentities,
  memoryPrivateIdentityStore,
} from "@/lib/privateIdentityStore";
import { __resetMemoryProfiles } from "@/lib/profileStore";

const request = new Request("http://localhost/api/contribution");

beforeEach(() => {
  authState.userId = null;
  __resetMemoryIdentityHandles();
  __resetMemoryProfiles();
  __resetMemoryPrivateIdentities();
});

describe("the contribution gate asks no age question", () => {
  it("admits an account with a handle and no age answer", async () => {
    authState.userId = "user-silent";
    expect(
      await memoryIdentityHandleStore.claim("user-silent", "silent_drinker"),
    ).toMatchObject({ ok: true });

    await expect(resolveContributionIdentity(request)).resolves.toMatchObject({
      ok: true,
      accountId: "user-silent",
      handle: "silent_drinker",
    });
  });

  it("admits an account whose stored date of birth says under 18", async () => {
    authState.userId = "user-minor";
    expect(
      await memoryPrivateIdentityStore.completeOnboarding({
        userId: "user-minor",
        handle: "young_drinker",
        dateOfBirth: "2012-01-01",
      }),
    ).toMatchObject({ ok: true });

    await expect(resolveContributionIdentity(request)).resolves.toMatchObject({
      ok: true,
      accountId: "user-minor",
      handle: "young_drinker",
    });
  });

  it("still refuses an account without a handle", async () => {
    authState.userId = "user-handleless";

    await expect(resolveContributionIdentity(request)).resolves.toMatchObject({
      ok: false,
      httpStatus: 409,
      body: {
        status: "onboarding_required",
        error: CONTRIBUTION_HANDLE_REFUSAL,
      },
    });
  });
});
