// Granting a founding number, walked through the real stores and the real
// claim route rather than a restatement of the rule.
//
// Three things have to hold, and each of them has already been got wrong
// somewhere in this codebase's history in one shape or another:
//   1. A hundred means a hundred. The hundred-and-first claim gets nothing and
//      is otherwise a completely ordinary, successful claim.
//   2. Two claims landing together never share a number.
//   3. A departed founder keeps their number, so nobody inherits it, and the
//      wall stops listing them.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
  };
});

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return { ...actual, callerUserId: async () => authState.userId };
});

import {
  __resetMemoryIdentityHandles,
  identityHandleStore,
} from "@/lib/identityHandleStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import {
  __resetMemoryProfiles,
  __seedMemoryOwnedProfile,
  __tombstoneMemoryProfile,
  profileStore,
} from "@/lib/profileStore";

beforeEach(() => {
  authState.userId = null;
  __resetMemoryProfiles();
  __resetMemoryIdentityHandles();
  __resetPintDrops();
});

describe("a founder who leaves", () => {
  it("keeps the number and drops off the wall, so nobody inherits it", async () => {
    const store = identityHandleStore();
    await store.claim("user-1", "first_in");
    await store.claim("user-2", "second_in");

    __tombstoneMemoryProfile("first_in");

    const wall = await profileStore().listFoundingMembers();
    expect(wall.map((row) => row.handle)).toEqual(["second_in"]);

    // The next claim is No. 3, not a recycled No. 1.
    const next = await store.claim("user-3", "third_in");
    expect(next.ok && next.foundingMemberNumber).toBe(3);
  });
});
