// The founders wall: /founders and the read behind it.
//
// The wall is public, so what it publishes is the question. It carries the
// number, the handle, the chosen display name and an approved avatar, which is
// exactly the directory's projection plus the number. Nothing about ownership,
// nothing private, and nobody who has left.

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

// The wall page mounts the site nav, which needs the App Router context this
// server-render harness has no way to provide. The nav is not what is under
// test here; the list is.
vi.mock("@/components/nav/SiteNav", () => ({
  default: () => null,
}));

const storeFailure = vi.hoisted(() => ({ throwOnList: false }));
vi.mock("@/lib/profileStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/profileStore")>();
  return {
    ...actual,
    profileStore: () => {
      const real = actual.profileStore();
      return {
        ...real,
        listFoundingMembers: async () => {
          if (storeFailure.throwOnList) throw new Error("store down");
          return real.listFoundingMembers();
        },
      };
    },
  };
});

import { GET as wallRoute } from "@/app/api/founding-members/route";
import { PATCH, POST } from "@/app/api/identity/onboarding/route";
import { __resetMemoryIdentityHandles } from "@/lib/identityHandleStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryPrivateIdentities } from "@/lib/privateIdentityStore";
import { __resetMemoryProfiles, __tombstoneMemoryProfile } from "@/lib/profileStore";

function onboard(userId: string, handle: string): Promise<Response> {
  authState.userId = userId;
  return POST(
    new Request("http://localhost/api/identity/onboarding", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handle, dateOfBirth: "1990-01-01", fullName: "Private Name" }),
    }),
  );
}

beforeEach(() => {
  authState.userId = null;
  storeFailure.throwOnList = false;
  __resetMemoryProfiles();
  __resetMemoryIdentityHandles();
  __resetMemoryPrivateIdentities();
  __resetPintDrops();
});

describe("GET /api/founding-members", () => {
  it("never publishes ownership, tombstones or private identity", async () => {
    await onboard("user-1", "early_bird");
    authState.userId = "user-1";
    await PATCH(
      new Request("http://localhost/api/identity/onboarding", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ gender: "self_described", genderSelfDescribed: "genderfluid" }),
      }),
    );
    authState.userId = null;

    const raw = await (
      await wallRoute(new Request("http://localhost/api/founding-members"))
    ).text();
    for (const leak of [
      "userId",
      "user_id",
      "user-1",
      "tombston",
      "dateOfBirth",
      "1990-01-01",
      "Private Name",
      "gender",
      "genderfluid",
      "email",
    ]) {
      expect(raw).not.toContain(leak);
    }
  });
});
