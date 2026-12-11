// WP7 find-your-lot search: claimed + live handles only, public projection,
// rate-limited, publicApiError envelope. Never emails or private identity.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
    clientIp: () => "203.0.113.9",
    hashIp: () => "a".repeat(64),
  };
});

const limitState = vi.hoisted(() => ({ limited: false }));
const authState = vi.hoisted(() => ({ signedIn: true }));
vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: async () => authState.signedIn
    ? { ok: true, actor: { profileId: "viewer", handle: "viewer" } }
    : { ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in to use Social." },
}));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return {
    ...actual,
    isLimited: async () => limitState.limited,
  };
});

const withdrawn = vi.hoisted(() => ({ handles: new Set<string>() }));
vi.mock("@/lib/accountPublicAccess.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/accountPublicAccess.server")>();
  return {
    ...actual,
    withdrawnHandles: async (handles: readonly string[]) =>
      new Set(handles.filter((handle) => withdrawn.handles.has(handle))),
  };
});

const auth = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", () => ({ callerUserId: async () => auth.userId }));

const searchState = vi.hoisted(() => ({
  rows: [] as Array<{
    id: string;
    handle: string;
    userId?: string;
    displayName?: string;
    tombstonedAt?: string;
    email?: string;
    visibility?: "public" | "private";
  }>,
}));

vi.mock("@/lib/profileStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/profileStore")>();
  return {
    ...actual,
    profileStore: () => ({
      searchClaimedByHandlePrefix: async (q: string, limit: number) => searchState.rows.filter((row) => row.handle.startsWith(q)).slice(0, limit),
      getHandleByUserId: async (id: string) => searchState.rows.find((row) => row.userId === id)?.handle ?? null,
      getById: async (id: string) => searchState.rows.find((row) => row.id === id) ?? null,
      getByHandle: async (handle: string) => searchState.rows.find((row) => row.handle === handle) ?? null,
    }),
    publicOwnedImageUrl: () => undefined,
    isProfileTombstoned: (profile: { tombstonedAt?: string } | null | undefined) =>
      typeof profile?.tombstonedAt === "string" && profile.tombstonedAt.length > 0,
  };
});

import { __setMemoryProfileWithdrawn, __resetMemoryProfileWithdrawals } from "@/lib/accountPublicAccess.server";
import * as discovery from "@/lib/peopleYouMayKnow.server";
import { socialConnectionStore, __resetMemorySocialConnections } from "@/lib/socialConnectionStore";
import { setSocialMemoryBlock, clearSocialMemoryBlocks } from "@/lib/socialBlockMemory";
import { GET } from "@/app/api/profiles/search/route";
import { __resetMemoryFollows, memoryFollowStore } from "@/lib/followStore";

function search(q: string, viewer?: string): Promise<Response> {
  const viewerQuery = viewer ? `&viewer=${encodeURIComponent(viewer)}` : "";
  return GET(
    new Request(`http://localhost/api/profiles/search?q=${encodeURIComponent(q)}${viewerQuery}`),
  );
}

beforeEach(() => {
  authState.signedIn = true;
  __resetMemoryProfileWithdrawals();
  auth.userId = null;
  __resetMemorySocialConnections();
  clearSocialMemoryBlocks();
  limitState.limited = false;
  searchState.rows = [];
  withdrawn.handles.clear();
  __resetMemoryFollows();
});

describe("GET /api/profiles/search", () => {
  it("refuses anonymous searches", async () => {
    authState.signedIn = false;
    expect((await search("sam")).status).toBe(401);
  });
  it("returns claimed prefix matches with public fields only", async () => {
    searchState.rows = [
      {
        id: "p1",
        handle: "samwise",
        userId: "user-sam",
        displayName: "Sam",
        email: "sam@example.com",
      },
      {
        id: "p2",
        handle: "samantha",
        // unclaimed - filtered out by the route
      },
    ];

    const res = await search("sam");
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body.matches).toEqual([
      { id: "p1", handle: "samwise", displayName: "Sam" },
    ]);
    const raw = JSON.stringify(body);
    for (const leak of [
      "userId",
      "user_id",
      "email",
      "dateOfBirth",
      "tombstoned",
      "avatarObjectKey",
      "user-sam",
      "sam@example.com",
    ]) {
      expect(raw).not.toContain(leak);
    }
  });

  it("refuses a short prefix with publicApiError", async () => {
    const res = await search("s");
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      code: "INVALID_REQUEST",
      retryable: false,
    });
  });

  it("rate-limits with the public envelope", async () => {
    limitState.limited = true;
    const res = await search("sam");
    expect(res.status).toBe(429);
    await expect(res.json()).resolves.toMatchObject({
      code: "RATE_LIMITED",
      retryable: true,
    });
  });

  it("excludes tombstoned claimed handles", async () => {
    searchState.rows = [
      {
        id: "p1",
        handle: "samwise",
        userId: "user-sam",
        tombstonedAt: "2026-01-01T00:00:00.000Z",
      },
      {
        id: "p2",
        handle: "samson",
        userId: "user-son",
      },
    ];

    const res = await search("sam");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.matches.map((m: { handle: string }) => m.handle)).toEqual([
      "samson",
    ]);
  });
});

describe("GET /api/profiles/search with a viewer", () => {
  const rows = ["sammate", "samfollowing", "samfans", "samnone", "sam"].map((handle) => ({
    id: `p-${handle}`,
    handle,
    userId: `user-${handle}`,
  }));

  async function relations(viewer?: string): Promise<Record<string, unknown>> {
    const res = await search("sam", viewer);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { matches: Array<{ handle: string; relation?: unknown }> };
    return Object.fromEntries(body.matches.map((match) => [match.handle, match.relation]));
  }

  it("says where each match stands with the viewer, so a mate is not offered a Follow", async () => {
    searchState.rows = rows;
    await memoryFollowStore.follow("viewer", "sammate");
    await memoryFollowStore.follow("sammate", "viewer");
    await memoryFollowStore.follow("viewer", "samfollowing");
    await memoryFollowStore.follow("samfans", "viewer");

    expect(await relations("viewer")).toEqual({
      sammate: "mates",
      samfollowing: "following",
      samfans: "follows_you",
      samnone: "none",
      sam: "none",
    });
  });

  it("leaves the viewer's own row without a relation", async () => {
    searchState.rows = rows;
    expect((await relations("sam")).sam).toBeUndefined();
  });

  it("carries no relation when nobody is named", async () => {
    searchState.rows = rows;
    await memoryFollowStore.follow("viewer", "sammate");
    expect(Object.values(await relations())).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("answers a withdrawn viewer like one who never existed", async () => {
    searchState.rows = rows;
    await memoryFollowStore.follow("viewer", "sammate");
    withdrawn.handles.add("viewer");
    expect(Object.values(await relations("viewer")).every((relation) => relation === undefined)).toBe(true);
  });
});

describe("memory searchClaimedByHandlePrefix (claimed + live only)", () => {
  it("drops unclaimed and tombstoned rows at the store", async () => {
    // Import the real memory store outside the route mock path.
    const {
      memoryProfileStore,
      __resetMemoryProfiles,
      __tombstoneMemoryProfile,
    } = await vi.importActual<typeof import("@/lib/profileStore")>(
      "@/lib/profileStore",
    );
    __resetMemoryProfiles();
    await memoryProfileStore.createOwned("samwise", "user-sam");
    await memoryProfileStore.ensure("samantha");
    __tombstoneMemoryProfile("samwise");
    await memoryProfileStore.createOwned("samson", "user-son");
    const rows = await memoryProfileStore.searchClaimedByHandlePrefix("sam", 8);
    expect(rows.map((r) => r.handle)).toEqual(["samson"]);
  });
});

describe("opted-in social handle lookup", () => {
  async function linked() {
    searchState.rows = [{ id: "owner-profile", userId: "owner", handle: "mate" }];
    await socialConnectionStore().saveManual("owner", {
      provider: "instagram", username: "night.owl", profileUrl: "https://instagram.com/night.owl/",
    });
  }
  it("never matches a public social link until its owner opts in, and stops after opt-out", async () => {
    await linked();
    expect((await (await search("night.owl")).json()).matches).toEqual([]);
    await socialConnectionStore().setDiscoverable("owner", "instagram", true, "night.owl");
    expect((await (await search("@NIGHT.OWL")).json()).matches).toEqual([{ id: "owner-profile", handle: "mate" }]);
    expect((await (await search("night.ow")).json()).matches).toEqual([]);
    await socialConnectionStore().setDiscoverable("owner", "instagram", false, "night.owl");
    expect((await (await search("night.owl")).json()).matches).toEqual([]);
  });
  it("hides private, deleted and withdrawn owners even after opt-in", async () => {
    await linked();
    await socialConnectionStore().setDiscoverable("owner", "instagram", true, "night.owl");
    const owner = searchState.rows[0];
    if (!owner) throw new Error("Missing test owner.");
    owner.visibility = "private";
    expect((await (await search("night.owl")).json()).matches).toEqual([]);
    owner.visibility = "public";
    owner.tombstonedAt = "2026-12-10T10:00:00Z";
    expect((await (await search("night.owl")).json()).matches).toEqual([]);
    delete owner.tombstonedAt;
    __setMemoryProfileWithdrawn("owner-profile", true);
    expect((await (await search("night.owl")).json()).matches).toEqual([]);
  });
  it.each([true, false])("uses verified identity for either-direction block checks: %s", async (reverse) => {
    await linked();
    await socialConnectionStore().setDiscoverable("owner", "instagram", true, "night.owl");
    searchState.rows.push({ id: "viewer-profile", handle: "viewer", userId: "viewer-user" });
    auth.userId = "viewer-user";
    setSocialMemoryBlock(reverse ? "owner-profile" : "viewer-profile", reverse ? "viewer-profile" : "owner-profile", true);
    expect((await (await search("night.owl", "someoneelse")).json()).matches).toEqual([]);
  });
  it("hides test accounts and fails closed when a block read cannot answer", async () => {
    await linked();
    await socialConnectionStore().setDiscoverable("owner", "instagram", true, "night.owl");
    const owner = searchState.rows[0];
    if (!owner) throw new Error("Missing test owner.");
    owner.handle = "pubmaxx_smoke";
    expect((await (await search("night.owl")).json()).matches).toEqual([]);
    owner.handle = "mate";
    searchState.rows.push({ id: "viewer-profile", handle: "viewer", userId: "viewer-user" });
    auth.userId = "viewer-user";
    const failed = vi.spyOn(discovery, "discoveryBlocked").mockRejectedValue(new Error("unavailable"));
    try {
      expect((await (await search("night.owl")).json()).matches).toEqual([]);
    } finally { failed.mockRestore(); }
  });
  it("ranks an exact opted-in social username before handle prefixes, before the limit", async () => {
    searchState.rows = [
      ...Array.from({ length: 8 }, (_, n) => ({ id: `prefix-${n}`, userId: `prefix-user-${n}`, handle: `mate${n}` })),
      { id: "exact-profile", userId: "exact-user", handle: "zed" },
    ];
    await socialConnectionStore().saveManual("exact-user", { provider: "instagram", username: "mate", profileUrl: "https://instagram.com/mate/" });
    await socialConnectionStore().setDiscoverable("exact-user", "instagram", true, "mate");
    const { matches } = await (await search("mate")).json();
    expect(matches).toHaveLength(8);
    expect(matches[0]).toEqual({ id: "exact-profile", handle: "zed" });
    expect(matches.slice(1).map((match: { handle: string }) => match.handle)).toEqual(["mate0", "mate1", "mate2", "mate3", "mate4", "mate5", "mate6"]);
  });

  it("resets consent when a link is replaced or removed", async () => {
    await linked();
    const store = socialConnectionStore();
    await store.setDiscoverable("owner", "instagram", true, "night.owl");
    await store.saveManual("owner", { provider: "instagram", username: "other", profileUrl: "https://instagram.com/other/" });
    expect(await store.findDiscoverableOwners("other")).toEqual([]);
    await expect(store.setDiscoverable("owner", "instagram", true, "night.owl")).rejects.toThrow("Link unavailable.");
    await store.setDiscoverable("owner", "instagram", true, "other");
    await store.disconnect("owner", "instagram");
    expect(await store.findDiscoverableOwners("other")).toEqual([]);
  });
});
