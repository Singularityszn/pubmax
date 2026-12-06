import { beforeEach, describe, expect, it, vi } from "vitest";

import type { VerifiedSocialActorResolution } from "@/lib/socialAccessServer";

const VERIFIED: VerifiedSocialActorResolution = { ok: true, actor: { profileId: "profile-a", handle: "alice", accountId: "account-a" }, authUserId: "user-a" };
const state = vi.hoisted(() => ({ limited: true, mediaReads: 0, imageReads: 0, venueReads: 0, graphReads: 0, access: null as unknown }));
vi.mock("@/lib/socialAccessServer", () => ({ requireVerifiedSocialActor: async () => state.access }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => state.limited }));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/supabase")>()),
  hashActor: () => "actor-hash",
  isSupabaseConfigured: () => false,
  requiresSupabaseStore: () => false,
}));
vi.mock("@/lib/socialPostConsentStore", () => ({ socialPostConsentStore: { mediaObjectKey: async () => { state.mediaReads += 1; return "social/media/image.jpg"; } } }));
vi.mock("@/lib/uploadedImage.server", () => ({ downloadUploadedImageObject: async () => {
  state.imageReads += 1;
  return { bytes: Buffer.from([255, 216, 255]), contentType: "image/jpeg" };
} }));
vi.mock("@/lib/venueIndex", () => ({ getVenueIndex: async () => { state.venueReads += 1; return new Map(); } }));
vi.mock("@/lib/venueKindFilters", () => ({ isPubVenueKind: () => true }));
vi.mock("@/lib/followStore", () => {
  const read = async () => { state.graphReads += 1; return ["bob"]; };
  return { followStore: () => ({ listFollowers: read, listFollowing: read, listMutuals: read, counts: async () => { state.graphReads += 1; return { followers: 1, following: 1 }; } }) };
});
vi.mock("@/lib/starterPacks.server", () => ({ loadStarterPacks: async () => { state.graphReads += 1; return { packs: [], truncated: false }; } }));

import { GET as media } from "@/app/api/social/media/[mediaId]/route";
import { GET as venues } from "@/app/api/social/venues/route";
import { GET as followers } from "@/app/api/profiles/[handle]/followers/route";
import { GET as following } from "@/app/api/profiles/[handle]/following/route";
import { GET as lot } from "@/app/api/profiles/[handle]/lot/route";
import { GET as starterPacks } from "@/app/api/starter-packs/route";

beforeEach(() => {
  delete process.env.PUBMAX_SOCIAL_FRIENDS_LAUNCH;
  Object.assign(state, { limited: true, mediaReads: 0, imageReads: 0, venueReads: 0, graphReads: 0, access: VERIFIED });
});

describe("protected Social read budgets", () => {
  it("returns an indistinguishable missing photo before authorization or download", async () => {
    const response = await media(new Request("http://localhost/api/social/media/11111111-1111-4111-8111-111111111111"), { params: Promise.resolve({ mediaId: "11111111-1111-4111-8111-111111111111" }) });
    expect(response.status).toBe(404);
    expect(state.mediaReads).toBe(0);
    expect(state.imageReads).toBe(0);
    expect(response.headers.get("Location")).toBeNull();
  });

  it("returns 429 before scanning the protected Venue index", async () => {
    const response = await venues(new Request("http://localhost/api/social/venues?q=proof"));
    expect(response.status).toBe(429);
    expect(state.venueReads).toBe(0);
  });
});

const handleParams = { params: Promise.resolve({ handle: "bob" }) };
const GRAPH_READS: ReadonlyArray<[string, () => Promise<Response>]> = [
  ["followers", () => followers(new Request("http://localhost/api/profiles/bob/followers"), handleParams)],
  ["following", () => following(new Request("http://localhost/api/profiles/bob/following"), handleParams)],
  ["lot", () => lot(new Request("http://localhost/api/profiles/bob/lot"), handleParams)],
  ["starter packs", () => starterPacks(new Request("http://localhost/api/starter-packs?viewer=bob"))],
];

describe("the follow graph and starter packs belong to Social", () => {
  it.each(GRAPH_READS)("%s refuses a caller with no account before reading the graph", async (_, read) => {
    state.limited = false;
    state.access = { ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in to use Social." };
    const response = await read();
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "SOCIAL_SIGN_IN_REQUIRED" });
    expect(state.graphReads).toBe(0);
  });

  it.each(GRAPH_READS)("%s asks an account without a handle to claim one", async (_, read) => {
    state.limited = false;
    state.access = { ok: false, status: 403, code: "SOCIAL_ONBOARDING_REQUIRED", error: "Choose a handle to use Social.", gate: "onboarding_required" };
    const response = await read();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "SOCIAL_ONBOARDING_REQUIRED" });
    expect(state.graphReads).toBe(0);
  });

  it.each(GRAPH_READS)("%s answers a verified Social account", async (_, read) => {
    state.limited = false;
    const response = await read();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toContain("no-store");
    expect(state.graphReads).toBeGreaterThan(0);
  });
});
