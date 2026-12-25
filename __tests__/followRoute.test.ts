import { beforeEach, describe, expect, it, vi } from "vitest";

// Pin the route to the process-memory backend even on Vercel, where production
// Supabase env vars are present. This follows the house pattern for social route
// tests: backend selection is at the @/lib/supabase seam, not NODE_ENV.
const storeState = vi.hoisted(() => ({ durable: false }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => storeState.durable,
    requiresSupabaseStore: () => false,
  };
});
// The profile read stays on the process-memory backend whichever answer
// `isSupabaseConfigured` gives, so a case can say "a durable store answered"
// without swapping the store the test seeded.
vi.mock("@/lib/profileStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/profileStore")>();
  return { ...actual, profileStore: () => actual.memoryProfileStore };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    callerUserId: async () => authState.userId,
  };
});

import { POST } from "@/app/api/profiles/[handle]/follow/route";
import { followStore, __resetMemoryFollows } from "@/lib/followStore";
import { __resetMemoryNotifications, notificationsStore } from "@/lib/notificationsStore";
import { clearSocialMemoryBlocks, setSocialMemoryBlock } from "@/lib/socialBlockMemory";
import {
  memoryProfileStore,
  __resetMemoryProfiles,
  __tombstoneMemoryProfile,
} from "@/lib/profileStore";

const URL_BASE = "http://localhost/api/profiles";

function follow(target: string, body: unknown): Promise<Response> {
  return POST(
    new Request(`${URL_BASE}/${encodeURIComponent(target)}/follow`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ handle: target }) },
  );
}

function expectNoStore(res: Response): void {
  expect(res.headers.get("Cache-Control")).toBe("no-store");
}

function asUser(userId: string): void {
  authState.userId = userId;
}

beforeEach(async () => {
  delete process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  storeState.durable = false;
  authState.userId = null;
  __resetMemoryFollows();
  __resetMemoryNotifications();
  __resetMemoryProfiles();
  clearSocialMemoryBlocks();
  await memoryProfileStore.createOwned("sam", "user-sam");
});

describe("POST /api/profiles/[handle]/follow", () => {
  it.each([true, false])("refuses a follow across a block in either direction (%s)", async (incoming) => {
    const ken = await memoryProfileStore.createOwned("ken", "user-ken");
    const sam = await memoryProfileStore.getByHandle("sam");
    if (!ken || !sam) throw new Error("Missing profiles");
    setSocialMemoryBlock(incoming ? sam.id : ken.id, incoming ? ken.id : sam.id, true);
    asUser("user-ken");

    expect((await follow("sam", { follower: "ken" })).status).toBe(404);
    expect(await followStore().isFollowing("ken", "sam")).toBe(false);
    expect((await notificationsStore().list("sam")).notifications).toEqual([]);
  });

  it("still limits repeated follow changes and supplies a retry delay", async () => {
    const handle = "followquota";
    await memoryProfileStore.createOwned(handle, "user-followquota");
    asUser("user-followquota");
    for (let index = 0; index < 8; index += 1) {
      expect((await follow("sam", { follower: handle })).status).toBe(200);
    }
    const response = await follow("sam", { follower: handle });
    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBe("60");
    expect(await followStore().isFollowing(handle, "sam")).toBe(true);
  });

  it("follows another handle and marks the personalized response no-store", async () => {
    asUser("user-ken");
    const res = await follow("sam", { follower: "ken" });
    expect(res.status).toBe(200);
    expectNoStore(res);
    expect(await res.json()).toEqual({
      following: true,
      counts: { followers: 1, following: 0 },
    });
  });

  it("answers a deleted target as a refusal rather than a retryable outage", async () => {
    asUser("user-ken");
    __tombstoneMemoryProfile("sam");

    const res = await follow("sam", { follower: "ken" });
    expect(res.status).toBe(404);
    expectNoStore(res);
    expect(await res.json()).toEqual({
      error: "That account isn't here any more.",
      code: "PROFILE_NOT_FOUND",
      retryable: false,
    });
    expect(await followStore().listFollowing("ken")).toEqual([]);
  });
});

describe("follow auth ownership — linked handle wins over body.follower", () => {
  it("follows as the auth-linked handle, ignoring a spoofed body.follower", async () => {
    await memoryProfileStore.createOwned("ken", "user-ken");
    asUser("user-ken");

    // Signed in as ken (linked); body claims mallory (unlinked) — write must use ken.
    const res = await follow("sam", { follower: "mallory" });
    expect(res.status).toBe(200);
    expectNoStore(res);
    expect(await res.json()).toEqual({
      following: true,
      counts: { followers: 1, following: 0 },
    });

    const store = followStore();
    expect(await store.isFollowing("ken", "sam")).toBe(true);
    expect(await store.isFollowing("mallory", "sam")).toBe(false);
  });
});

describe("follow actor — the founder's cross-account report", () => {
  it("lets the second account follow the first one's profile", async () => {
    // The founder's own handles are reserved (lib/pubmaxxIdentity.ts), so this
    // uses stand-ins for the same two accounts.
    // @alfie belongs to account A. @bea signs in as account B on the same
    // browser and taps Follow on /u/alfie. With a bearer token the route reads
    // the actor off the JWT, so B follows A. Anonymous, the same request read
    // as an unowned actor CLAIMING a linked handle - the 403 the founder saw.
    await memoryProfileStore.createOwned("alfie", "user-a");
    await memoryProfileStore.createOwned("bea", "user-b");

    asUser("user-b");
    const signedIn = await follow("alfie", { follower: "bea" });
    expect(signedIn.status).toBe(200);
    expect(await followStore().isFollowing("bea", "alfie")).toBe(true);
  });

  it("still refuses an anonymous request claiming a linked handle", async () => {
    // The demo path may assert an UNLINKED handle; a claimed one needs its owner.
    await memoryProfileStore.createOwned("alfie", "user-a");
    await memoryProfileStore.createOwned("bea", "user-b");

    const res = await follow("alfie", { follower: "bea" });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: "Sign in to follow them.",
      code: "UNAUTHENTICATED",
      retryable: false,
    });
    expect(await followStore().isFollowing("bea", "alfie")).toBe(false);
  });
});

describe("mutual add invite route", () => {
  it("authenticates consent, accepts both edges, and falls back after revocation", async () => {
    await memoryProfileStore.createOwned("mutualhost", "mutual-host-user");
    await memoryProfileStore.createOwned("mutualguest", "mutual-guest-user");
    asUser("mutual-host-user");
    const made = await follow("mutualhost", { action: "create_invite" });
    expect(made.status).toBe(200);
    const { token } = await made.json();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    asUser("mutual-guest-user");
    const accepted = await follow("mutualhost", { token });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ following: true, mutual: true, inviteStatus: "accepted" });
    const followKinds = async (handle: string) =>
      (await notificationsStore().list(handle)).notifications.filter((n) => n.kind === "follow").map((n) => n.actorHandle);
    expect(await followKinds("mutualhost")).toEqual(["mutualguest"]);
    expect(await followKinds("mutualguest")).toEqual(["mutualhost"]);
    await follow("mutualhost", { token });
    expect(await followKinds("mutualhost")).toEqual(["mutualguest"]);
    asUser("mutual-host-user");
    expect((await follow("mutualhost", { action: "revoke_invite", token })).status).toBe(200);
    await memoryProfileStore.createOwned("mutualthird", "mutual-third-user");
    asUser("mutual-third-user");
    const fallback = await follow("mutualhost", { token });
    expect(await fallback.json()).toMatchObject({ following: true, mutual: false, inviteStatus: "fallback" });
    expect(await followStore().isFollowing("mutualhost", "mutualthird")).toBe(false);
  });

  it("lets an owner revoke all links without a token and keeps self-follow prohibited", async () => {
    await memoryProfileStore.createOwned("allhost", "all-host-user");
    await memoryProfileStore.createOwned("allguest", "all-guest-user");
    asUser("all-host-user");
    const { token } = await (await follow("allhost", { action: "create_invite" })).json();
    const own = await follow("allhost", { token });
    expect(own.status).toBe(400);
    expect(await own.json()).toMatchObject({ error: "You can't add yourself." });
    expect(await followStore().isFollowing("allhost", "allhost")).toBe(false);
    asUser("all-guest-user");
    expect((await follow("allhost", { action: "revoke_all_invites" })).status).toBe(404);
    asUser("all-host-user");
    expect(await (await follow("allhost", { action: "revoke_all_invites" })).json()).toEqual({ status: "ok" });
    asUser("all-guest-user");
    expect(await (await follow("allhost", { token })).json()).toMatchObject({ following: true, mutual: false, inviteStatus: "fallback" });
  });
});
