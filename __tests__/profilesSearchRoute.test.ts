// WP7 find-your-lot search: claimed + live handles only, public projection,
// rate-limited, publicApiError envelope. Never emails or private identity.

import { beforeEach, describe, expect, it, vi } from "vitest";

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
  nameReads: 0,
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
      listClaimedProfiles: async ({ limit = 24, afterHandle = "" }) => searchState.rows
        .filter((row) => row.userId && !row.tombstonedAt && row.handle > afterHandle)
        .sort((a, b) => a.handle < b.handle ? -1 : 1).slice(0, limit),
      getDiscoveryProfilesByHandles: async (handles: readonly string[]) => {
        searchState.nameReads += 1;
        return new Map(searchState.rows.filter((row) => handles.includes(row.handle)).map((row) => [row.handle, row]));
      },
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
import { __resetMemoryFollows } from "@/lib/followStore";
import { memoryMessagesStore } from "@/lib/messagesStore";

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
  searchState.nameReads = 0;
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

  it("finds a person by any word of their name, and keeps private and blocked people out", async () => {
    searchState.rows = [
      { id: "viewer-profile", handle: "viewer", userId: "viewer-user" },
      { id: "shown", handle: "pintfan", userId: "u1", displayName: "Sam One" },
      { id: "private", handle: "quiet", userId: "u2", displayName: "Sam One", visibility: "private" },
      { id: "blocked", handle: "rude", userId: "u3", displayName: "Sam One" },
    ];
    auth.userId = "viewer-user";
    setSocialMemoryBlock("blocked", "viewer-profile", true);
    const found = async (q: string) =>
      (await (await search(q)).json()).matches.map((match: { handle: string }) => match.handle);
    expect(await found("Sam  One")).toEqual(["pintfan"]);
    expect(await found("one")).toEqual(["pintfan"]);
    expect(await found("am one")).toEqual([]);
    expect((await search("sam*")).status).toBe(400);
  });

  const named = (prefix: string, count: number, name: string, visibility?: "private") =>
    Array.from({ length: count }, (_, n) => {
      const handle = `${prefix}${String(n).padStart(3, "0")}`;
      return { id: `p-${handle}`, handle, userId: `u-${handle}`, displayName: name, visibility };
    });

  it("finds a public person behind hidden people with the same name", async () => {
    searchState.rows = [...named("a", 30, "Sam One", "private"), ...named("z", 1, "Sam One")];
    for (const q of ["sam one", "one"]) {
      expect((await (await search(q)).json()).matches.map((match: { handle: string }) => match.handle)).toEqual(["z000"]);
    }
  });

  it("finds a name past the first page of in-memory profiles", async () => {
    searchState.rows = [...named("a", 48, "Somebody Else"), ...named("z", 1, "Sam One")];
    expect((await (await search("sam")).json()).matches).toHaveLength(1);
  });

  it("stops reading names at a limit, and as soon as the list is full", async () => {
    searchState.rows = named("a", 400, "Sam One", "private");
    expect((await (await search("sam one")).json()).matches).toEqual([]);
    expect(searchState.nameReads).toBe(4);
    searchState.nameReads = 0;
    searchState.rows = named("a", 400, "Sam One");
    expect((await (await search("sam one")).json()).matches).toHaveLength(8);
    expect(searchState.nameReads).toBe(1);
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

  it("tells only the picker, and only about the caller, whom they can message", async () => {
    searchState.rows = rows;
    auth.userId = "user-sam";
    await memoryMessagesStore.openConversation("sam", "samnone");
    const asked = async (query: string) => {
      const res = await GET(new Request(`http://localhost/api/profiles/search?q=sam&${query}`));
      const { matches } = (await res.json()) as { matches: Array<{ handle: string; canMessage?: boolean }> };
      return Object.fromEntries(matches.map((match) => [match.handle, match.canMessage]));
    };
    expect(await asked("viewer=sam&chats=1")).toMatchObject({ samnone: true, samfans: false });
    expect(await asked("viewer=sam")).toMatchObject({ samnone: undefined });
    auth.userId = "user-samfans";
    expect(await asked("viewer=sam&chats=1")).toMatchObject({ samnone: false });
  });

  it("leaves the viewer's own row without a relation", async () => {
    searchState.rows = rows;
    expect((await relations("sam")).sam).toBeUndefined();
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
