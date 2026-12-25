import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/socialAccountState.server", () => ({ readSocialAccountState: async () => "ready" }));
// These reads need a verified Social account. That gate is proved in
// socialReadProtectionRoutes.test.ts; this file proves what the read answers.
vi.mock("@/lib/socialAccessServer", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/socialAccessServer")>()),
  // The same sign-in opens the gate and owns the handle.
  requireVerifiedSocialActor: async () => {
    const handle = authState.userId === "user-suspended" ? "suspendedbob" : "viewer";
    return { ok: true, actor: { accountId: `account-${handle}`, profileId: `profile-${handle}`, handle }, authUserId: `user-${handle}` };
  },
}));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => false, requiresSupabaseStore: () => false };
});

const authState = vi.hoisted(() => ({
  userId: null as string | null,
  lookups: 0,
}));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    verifyCallerAuth: async () => {
      authState.lookups += 1;
      return authState.userId
        ? { status: "verified", identity: { id: authState.userId, email: null, createdAt: null } }
        : { status: "absent" };
    },
    callerUserId: async () => {
      authState.lookups += 1;
      return authState.userId;
    },
  };
});

const withdrawalRead = vi.hoisted(() => ({ fails: false }));
vi.mock("@/lib/accountPublicAccess.server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/accountPublicAccess.server")>();
  return {
    ...actual,
    withdrawnHandles: async (handles: readonly string[]) => {
      if (withdrawalRead.fails) throw new Error("withdrawal read unavailable");
      return actual.withdrawnHandles(handles);
    },
  };
});

const coverRead = vi.hoisted(() => ({ fails: false }));
vi.mock("@/lib/profileCoverPhotoStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/profileCoverPhotoStore")>();
  return {
    ...actual,
    publicCoverUrls: async (profileId: string) => {
      if (coverRead.fails) throw new Error("cover read unavailable");
      return actual.publicCoverUrls(profileId);
    },
  };
});

import { GET as getFollowers } from "@/app/api/profiles/[handle]/followers/route";
import { GET as getFollowing } from "@/app/api/profiles/[handle]/following/route";
import { GET as getLot } from "@/app/api/profiles/[handle]/lot/route";
import { GET as getProfile, PATCH as patchProfile } from "@/app/api/profiles/[handle]/route";
import { POST as claimHandle } from "@/app/api/identity/handle/claim/route";
import ProfilePage, { generateMetadata } from "@/app/u/[handle]/page";
import { generateMetadata as savedListMetadata } from "@/app/u/[handle]/lists/[listType]/page";
import { GET as getSavedPubs } from "@/app/api/saved-pubs/route";
import { GET as getListFollows } from "@/app/api/saved-pubs/list-follows/route";
import {
  __resetMemoryProfileWithdrawals,
  __setMemoryAuthUserBanned,
  __setMemoryProfileWithdrawn,
} from "@/lib/accountPublicAccess.server";
import { __resetMemoryFollows, followStore } from "@/lib/followStore";
import { __resetMemoryIdentityHandles } from "@/lib/identityHandleStore";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile, profileStore } from "@/lib/profileStore";
import {
  __resetMemorySavedListFollows,
  __resetMemorySavedLists,
  __resetMemorySavedPubs,
  memorySavedListsStore,
  memorySavedPubsStore,
  savedListFollowsStore,
} from "@/lib/savedPubsStore";

const UNKNOWN = "neverexisted_qa9";
const LIST = "Date night";

const subjects = [
  { kind: "unknown", handle: UNKNOWN },
  { kind: "withdrawn", handle: "suspendedbob" },
  { kind: "banned", handle: "bannedbob" },
] as const;

async function answered(response: Response): Promise<{ status: number; body: unknown }> {
  return { status: response.status, body: await response.json() };
}

function profile(handle: string, viewer?: string): Promise<Response> {
  const query = viewer ? `?viewer=${encodeURIComponent(viewer)}` : "";
  return getProfile(new Request(`http://localhost/api/profiles/${handle}${query}`), {
    params: Promise.resolve({ handle }),
  });
}

function lot(handle: string): Promise<Response> {
  return getLot(new Request(`http://localhost/api/profiles/${handle}/lot`), {
    params: Promise.resolve({ handle }),
  });
}

function followers(handle: string): Promise<Response> {
  return getFollowers(new Request(`http://localhost/api/profiles/${handle}/followers`), {
    params: Promise.resolve({ handle }),
  });
}

function following(handle: string): Promise<Response> {
  return getFollowing(new Request(`http://localhost/api/profiles/${handle}/following`), {
    params: Promise.resolve({ handle }),
  });
}

function claimAnonymously(handle: string): Promise<Response> {
  return patchProfile(
    new Request(`http://localhost/api/profiles/${handle}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ displayName: "Night Owl" }),
    }),
    { params: Promise.resolve({ handle }) },
  );
}

function claimSignedIn(handle: string): Promise<Response> {
  return claimHandle(
    new Request("http://localhost/api/identity/handle/claim", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handle }),
    }),
  );
}

beforeEach(async () => {
  authState.userId = null;
  authState.lookups = 0;
  withdrawalRead.fails = false;
  coverRead.fails = false;
  __resetMemoryIdentityHandles();
  delete process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  __resetMemoryFollows();
  __resetMemoryProfiles();
  __resetMemoryProfileWithdrawals();
  __resetMemorySavedPubs();
  __resetMemorySavedLists();
  __resetMemorySavedListFollows();

  const suspended = __seedMemoryOwnedProfile("suspendedbob", "user-suspended");
  const banned = __seedMemoryOwnedProfile("bannedbob", "user-banned");
  __seedMemoryOwnedProfile("alice", "user-alice");
  __seedMemoryOwnedProfile("sam", "user-sam");

  const follows = followStore();
  await follows.follow("alice", "suspendedbob");
  await follows.follow("suspendedbob", "alice");
  await follows.follow("alice", "bannedbob");
  await follows.follow("bannedbob", "alice");
  await follows.follow("alice", "sam");
  await follows.follow("sam", "alice");
  await follows.follow("suspendedbob", "sam");
  await follows.follow("bannedbob", "sam");

  for (const owner of ["suspendedbob", "bannedbob", "sam"]) {
    await memorySavedPubsStore.toggleSaved({ handle: owner, venueId: "venue-parity-1", listType: LIST });
    await memorySavedListsStore.createList(owner, LIST);
  }
  const listFollows = savedListFollowsStore();
  await listFollows.followList("alice", "suspendedbob", LIST);
  await listFollows.followList("alice", "bannedbob", LIST);
  await listFollows.followList("alice", "sam", LIST);
  await listFollows.followList("suspendedbob", "sam", LIST);
  await listFollows.followList("bannedbob", "sam", LIST);
  __setMemoryProfileWithdrawn(suspended.id, true);
  __setMemoryAuthUserBanned(banned.userId ?? "user-banned", true);
});

function get(handler: (request: Request) => Promise<Response>, path: string): Promise<Response> {
  return handler(new Request(`http://localhost${path}`));
}

function listParams(handle: string) {
  return { params: Promise.resolve({ handle, listType: encodeURIComponent(LIST) }) };
}

describe("public handle parity", () => {
  it.each(subjects)("$kind profile answers like an unknown handle", async ({ handle }) => {
    const unknown = await answered(await profile(UNKNOWN));
    const subject = await answered(await profile(handle));
    expect(subject).toEqual(unknown);
    expect(subject.status).toBe(200);
    expect(subject.body).toMatchObject({ profile: null, projection: "full" });
  });

  it("answers a suspended handle like an unknown handle when its card read fails", async () => {
    const unknown = await answered(await profile(UNKNOWN));
    coverRead.fails = true;
    expect(await answered(await profile("suspendedbob"))).toEqual(unknown);
  });

  it("answers another account's profile read for a suspended handle like an unknown handle", async () => {
    authState.userId = "user-sam";
    expect(await answered(await profile("suspendedbob"))).toEqual(await answered(await profile(UNKNOWN)));
  });

  it.each(subjects)("$kind lot answers like an unknown handle", async ({ handle }) => {
    expect(await answered(await lot(handle))).toEqual(await answered(await lot(UNKNOWN)));
  });

  it.each(subjects)("$kind followers answers like an unknown handle", async ({ handle }) => {
    expect(await answered(await followers(handle))).toEqual(await answered(await followers(UNKNOWN)));
  });

  it.each(subjects)("$kind following answers like an unknown handle", async ({ handle }) => {
    expect(await answered(await following(handle))).toEqual(await answered(await following(UNKNOWN)));
  });

  it.each(["suspendedbob", "bannedbob"])(
    "answers a %s viewer on a live profile like a viewer who never existed",
    async (handle) => {
      const unknown = await answered(await profile("alice", UNKNOWN));
      const withdrawn = await answered(await profile("alice", handle));
      const flags = (body: unknown) => {
        const card = body as { viewerFollowing?: boolean; followsViewer?: boolean };
        return { viewerFollowing: card.viewerFollowing, followsViewer: card.followsViewer };
      };
      expect(flags(unknown.body)).toEqual({ viewerFollowing: false, followsViewer: false });
      expect(flags(withdrawn.body)).toEqual(flags(unknown.body));
    },
  );

  it("answers another account's graph reads for a suspended handle like an unknown handle", async () => {
    authState.userId = "user-sam";
    expect(await answered(await following("suspendedbob"))).toEqual(await answered(await following(UNKNOWN)));
    expect(await answered(await followers("suspendedbob"))).toEqual(await answered(await followers(UNKNOWN)));
    expect(await answered(await lot("suspendedbob"))).toEqual(await answered(await lot(UNKNOWN)));
  });

  it("omits a banned or withdrawn mutual from a live lot", async () => {
    const body = (await (await lot("alice")).json()) as { lot: string[] };
    expect(body.lot).toEqual(["sam"]);
  });
});

describe("public profile page parity", () => {
  it.each(subjects)("$kind handle returns the same not-found response as an unknown handle", async ({ handle }) => {
    await expect(
      ProfilePage({ params: Promise.resolve({ handle }) }),
    ).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
  });

  it.each(subjects)("$kind handle publishes the same metadata as an unknown handle", async ({ handle }) => {
    const metadata = await generateMetadata({ params: Promise.resolve({ handle }) });
    const unknown = await generateMetadata({ params: Promise.resolve({ handle: UNKNOWN }) });
    expect(JSON.stringify(metadata).replaceAll(handle, UNKNOWN)).toBe(JSON.stringify(unknown));
  });
});

describe("handle claim parity", () => {
  it("returns a retryable error when the viewer withdrawal lookup fails", async () => {
    withdrawalRead.fails = true;
    const response = await profile("alice", "sam");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      error: "Profile storage is unavailable.", code: "STORE_UNAVAILABLE", retryable: true,
    });
  });

  it("answers an anonymous write on a handle nobody owns with 404 and stores nothing", async () => {
    const result = await answered(await claimAnonymously(UNKNOWN));
    expect(result.status).toBe(404);
    expect(await profileStore().getByHandle(UNKNOWN)).toBeNull();
  });

  it.each(["suspendedbob", "bannedbob"])(
    "refuses a stranger's write on %s exactly like a write on a live owned handle",
    async (handle) => {
      const live = await answered(await claimAnonymously("alice"));
      expect(live.status).toBe(403);
      expect(await answered(await claimAnonymously(handle))).toEqual(live);
    },
  );

  it.each(["suspendedbob", "bannedbob"])(
    "refuses another account's write on %s exactly like a write on a live owned handle",
    async (handle) => {
      authState.userId = "user-sam";
      const live = await answered(await claimAnonymously("alice"));
      expect(live.status).toBe(403);
      expect(await answered(await claimAnonymously(handle))).toEqual(live);
    },
  );

  it.each(["suspendedbob", "bannedbob"])(
    "answers a signed-in claim on %s exactly like a claim on a live taken handle",
    async (handle) => {
      authState.userId = "user-claimant";
      const taken = await answered(await claimSignedIn("alice"));
      expect(taken.status).toBe(409);
      expect(await answered(await claimSignedIn(handle))).toEqual(taken);
    },
  );
});

describe("saved list parity", () => {
  it("leaves list counts unknown when the withdrawal read fails", async () => {
    withdrawalRead.fails = true;
    const path = `/api/saved-pubs/list-follows?follower=alice&owner=sam&listType=${encodeURIComponent(LIST)}`;
    expect(await answered(await get(getListFollows, path))).toEqual({
      status: 200,
      body: { status: "unavailable", following: null, counts: { followers: null, savedPubs: null } },
    });
    expect(
      await answered(await get(getListFollows, "/api/saved-pubs/list-follows?follower=alice")),
    ).toEqual({ status: 200, body: { status: "unavailable", followedLists: null } });
    expect(JSON.stringify(await savedListMetadata(listParams("sam")))).not.toContain("0 followers");
  });

  it("answers another account's list-follow reads for a suspended handle like an unknown handle", async () => {
    authState.userId = "user-sam";
    const path = (follower: string, owner?: string) =>
      owner
        ? `/api/saved-pubs/list-follows?follower=${follower}&owner=${owner}&listType=${encodeURIComponent(LIST)}`
        : `/api/saved-pubs/list-follows?follower=${follower}`;
    expect(await answered(await get(getListFollows, path("suspendedbob")))).toEqual(
      await answered(await get(getListFollows, path(UNKNOWN))),
    );
    expect(await answered(await get(getListFollows, path("suspendedbob", "sam")))).toEqual(
      await answered(await get(getListFollows, path(UNKNOWN, "sam"))),
    );
    expect(await answered(await get(getListFollows, path("alice", "suspendedbob")))).toEqual(
      await answered(await get(getListFollows, path("alice", UNKNOWN))),
    );
  });

  it("hides a suspended owner's saves and lists from another account", async () => {
    authState.userId = "user-sam";
    expect(await answered(await get(getSavedPubs, "/api/saved-pubs?handle=suspendedbob"))).toEqual(
      await answered(await get(getSavedPubs, `/api/saved-pubs?handle=${UNKNOWN}`)),
    );
    expect(await answered(await get(getSavedPubs, "/api/saved-pubs?handle=suspendedbob&lists=1"))).toEqual(
      await answered(await get(getSavedPubs, `/api/saved-pubs?handle=${UNKNOWN}&lists=1`)),
    );
  });

  it("still serves a live account's saved list", async () => {
    const body = (await (await get(getSavedPubs, "/api/saved-pubs?handle=sam")).json()) as {
      saved: unknown[];
    };
    expect(body.saved).toHaveLength(1);
  });

  it.each(subjects)("$kind saved pubs answer like an unknown handle", async ({ handle }) => {
    expect(await answered(await get(getSavedPubs, `/api/saved-pubs?handle=${handle}`))).toEqual(
      await answered(await get(getSavedPubs, `/api/saved-pubs?handle=${UNKNOWN}`)),
    );
  });

  it.each(subjects)("$kind followed lists answer like an unknown handle", async ({ handle }) => {
    expect(await answered(await get(getListFollows, `/api/saved-pubs/list-follows?follower=${handle}`))).toEqual(
      await answered(await get(getListFollows, `/api/saved-pubs/list-follows?follower=${UNKNOWN}`)),
    );
  });

  it("omits a banned or withdrawn owner's list from a live follower's followed lists", async () => {
    const body = (await (await get(getListFollows, "/api/saved-pubs/list-follows?follower=alice")).json()) as {
      followedLists: Array<{ ownerHandle: string }>;
    };
    expect(body.followedLists.map((list) => list.ownerHandle)).toEqual(["sam"]);
  });
});
