import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
const state = vi.hoisted(() => ({
  access: {
    ok: true,
    actor: { accountId: "account-a", profileId: "profile-a", handle: "alice" },
    authUserId: "auth-user-a",
  } as unknown,
  imageRefused: false,
  graphicRefused: false,
  calls: [] as Array<{ name: string; args: unknown[] }>,
  limitCalls: [] as unknown[][],
  read: null as unknown,
  feedPage: null as unknown,
  ownedRead: null as unknown,
  limited: false,
  frozen: false,
  accessCalls: 0,
  venueLookup: {
    status: "found",
    canonicalId: "venue-canonical",
    venue: { id: "venue-canonical", name: "The Venue", borough: "Camden", lat: 0, lng: 0, kind: "pub" },
  } as unknown,
  removedObjects: [] as string[],
  createError: null as Error | null,
  editError: null as Error | null,
  removeError: null as Error | null,
  createRequestReads: 0,
  createWinnerMediaId: null as string | null,
  lastUploadedMediaId: null as string | null,
  createPrior: null as { digest: string; mediaId: string | null } | null,
  approvedTags: new Map<string, Array<{ handle: string }>>(),
}));
vi.mock("@/lib/pintDrops", () => ({
  isLimited: async (...args: unknown[]) => {
    state.limitCalls.push(args);
    return state.limited;
  },
}));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(),
  hashActor: () => "salted-profile-digest",
}));
vi.mock("@/lib/opsFreeze", () => ({
  socialFreezeResponse: () => state.frozen
    ? Response.json({ code: "SOCIAL_FROZEN" }, { status: 503 })
    : null,
}));
vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: async () => {
    state.accessCalls += 1;
    return state.access;
  },
}));
vi.mock("@/lib/venueIndex", () => ({
  lookupCanonicalVenue: async () => state.venueLookup,
}));
vi.mock("@/lib/socialPostModeration", async (original) => {
  const originalModule = await original<typeof import("@/lib/socialPostModeration")>();
  return {
    ...originalModule,
    checkSocialImage: (bytes: Buffer) => originalModule.checkSocialImage(bytes, {
      apiKey: "test-key",
      fetcher: async () => Response.json({ results: [{ categories: {
        sexual: state.imageRefused,
        "sexual/minors": false,
        "violence/graphic": state.graphicRefused,
        "illicit/violent": false,
      } }] }),
    }),
  };
});
vi.mock("@/lib/socialPostMedia.server", () => ({
  prepareSocialPhoto: async () => ({
    bytes: Buffer.from("normalised"), contentType: "image/jpeg",
    width: 640, height: 480, byteSize: 10, sha256: "a".repeat(64),
  }),
  uploadPreparedSocialPhoto: async (_owner: string, prepared: Record<string, unknown>, _storage: unknown, requestedMediaId?: string, requestedObjectKey?: string, requestedGeneration?: string) => {
    state.lastUploadedMediaId = requestedMediaId ?? "11111111-1111-4111-8111-111111111112";
    const generation = requestedGeneration ?? "22222222-2222-4222-8222-222222222222";
    return { ...prepared, mediaId: state.lastUploadedMediaId, generation, objectKey: requestedObjectKey ?? `social/${state.lastUploadedMediaId}/${generation}/image.jpg` };
  },
  reserveSocialPhotoUpload: async (_owner: string, prepared: Record<string, unknown>, requestedMediaId?: string) => {
    const mediaId = requestedMediaId ?? "11111111-1111-4111-8111-111111111112";
    const generation = "22222222-2222-4222-8222-222222222222";
    return { ...prepared, mediaId, generation, objectKey: `social/${mediaId}/${generation}/image.jpg` };
  },
  reconcileSocialPhotoUpload: async (_owner: string, mediaId: string, generation: string) => {
    const winner = state.createWinnerMediaId === "uploaded" ? state.lastUploadedMediaId : state.createWinnerMediaId;
    if (winner === mediaId) return false;
    state.removedObjects.push(`social/${mediaId}/${generation}/image.jpg`);
    return true;
  },
  SocialPhotoError: class SocialPhotoError extends Error {
    code = "INVALID_TYPE";
  },
  SOCIAL_PHOTO_MAX_BYTES: 10 * 1024 * 1024,
}));
vi.mock("@/lib/socialPostCreateRequest.server", () => ({
  readSocialPostCreateRequest: async () => {
    state.createRequestReads += 1;
    if (state.createPrior) return state.createPrior;
    return state.createRequestReads > 1 && state.createWinnerMediaId
      ? { digest: "f".repeat(64), mediaId: state.createWinnerMediaId === "uploaded" ? state.lastUploadedMediaId : state.createWinnerMediaId }
      : null;
  },
}));
vi.mock("@/lib/socialPostConsentStore", () => ({
  socialPostConsentStore: {
    approvedTags: async () => state.approvedTags,
  },
}));
vi.mock("@/lib/socialPostStore", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/socialPostStore")>();
  return {
    ...original,
    socialPostStore: () => ({
      create: async (...args: unknown[]) => {
        state.calls.push({ name: "create", args });
        if (state.createError) throw state.createError;
        const fields = args[1] as { venueId?: string | null };
        return {
          id: "post-1", body: "Hello", moderationState: "approved",
          author: { handle: "alice" },
          venueId: fields.venueId ?? null,
          venueName: null,
          venueProjected: Boolean(fields.venueId),
          ownedByViewer: true,
        };
      },
      feed: async (...args: unknown[]) => {
        state.calls.push({ name: "feed", args });
        return state.feedPage ?? { posts: [], nextCursor: null, scannedThrough: null };
      },
      read: async (...args: unknown[]) => {
        state.calls.push({ name: "read", args });
        return state.read;
      },
      readOwned: async (...args: unknown[]) => {
        state.calls.push({ name: "readOwned", args });
        return state.ownedRead;
      },
      edit: async (...args: unknown[]) => {
        state.calls.push({ name: "edit", args });
        if (state.editError) throw state.editError;
        return { id: "post-1", body: "Changed", revision: Number(args[2]) + 1, mutationVersion: Number(args[2]) + 1, moderationState: "pending" };
      },
      remove: async (...args: unknown[]) => {
        state.calls.push({ name: "remove", args });
        if (state.removeError) throw state.removeError;
        return true;
      },
    }),
  };
});
import { GET as list, POST } from "@/app/api/social/posts/route";
import { GET as read, PATCH } from "@/app/api/social/posts/[postId]/route";
import { SocialPostStoreError } from "@/lib/socialPostStore";
import { socialPhotoMediaId, socialPostRequestDigest } from "@/lib/socialPostIdempotency.server";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile } from "@/lib/profileStore";
import { __resetMemoryProfileWithdrawals, __setMemoryProfileWithdrawn } from "@/lib/accountPublicAccess.server";
const actor = { accountId: "account-a", profileId: "profile-a", handle: "alice" };
function request(path: string, method = "GET", body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    ...(body === undefined ? {} : {
      headers: { "Content-Type": "application/json", ...(method === "POST" ? { "Idempotency-Key": "test-social-post-key" } : {}) },
      body: JSON.stringify(body),
    }),
  });
}
function photoCreateRequest(post: unknown, key: string, method = "POST"): Request {
  const form = new FormData();
  form.set("post", JSON.stringify(post));
  form.set("photo", new File([Buffer.from([0xff, 0xd8, 0xff])], "night.jpg", { type: "image/jpeg" }));
  return new Request("http://localhost/api/social/posts", {
    method, headers: { "Idempotency-Key": key }, body: form,
  });
}

beforeEach(() => {
  state.access = { ok: true, actor, authUserId: "auth-user-a" };
  state.calls = [];
  state.imageRefused = false;
  state.graphicRefused = false;
  state.limitCalls = [];
  state.read = null;
  state.feedPage = null;
  __resetMemoryProfiles();
  __resetMemoryProfileWithdrawals();
  state.ownedRead = null;
  state.limited = false;
  state.frozen = false;
  state.accessCalls = 0;
  state.venueLookup = {
    status: "found",
    canonicalId: "venue-canonical",
    venue: { id: "venue-canonical", name: "The Venue", borough: "Camden", lat: 0, lng: 0, kind: "pub" },
  };
  state.removedObjects = [];
  state.createError = null;
  state.editError = null;
  state.removeError = null;
  state.createRequestReads = 0;
  state.createWinnerMediaId = null;
  state.lastUploadedMediaId = null;
  state.createPrior = null;
  state.approvedTags = new Map();
});

describe("/api/social/posts", () => {
  it("does not require a write key for feed reads but rejects missing create keys", async () => {
    expect((await list(request("/api/social/posts?lane=discover"))).status).toBe(200);
    const response = await POST(new Request("http://localhost/api/social/posts", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "standard", visibility: "friends", body: "Words", commentPolicy: "open" }),
    }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({ code: "INVALID_IDEMPOTENCY_KEY" });
  });

  // The signed-out London lane is the one exception, proved in
  // __tests__/socialLondonLaneRoute.test.ts.
  it("requires verified Social access for every signed-in lane read", async () => {
    state.access = {
      ok: false,
      status: 403,
      code: "SOCIAL_ADULT_VERIFICATION_REQUIRED",
      error: "Adult verification is needed for Social.",
    };
    const response = await list(request("/api/social/posts?lane=discover"));
    expect(response.status).toBe(403);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(state.calls).toEqual([]);
  });
  it("passes only server actor and bounded lane inputs to the store", async () => {
    const response = await list(request("/api/social/posts?lane=nearby&area=camden&limit=20"));
    expect(response.status).toBe(200);
    expect(state.calls).toEqual([{
      name: "feed",
      args: [actor, { lane: "nearby", area: "camden", cursor: null, limit: 20 }],
    }]);
    expect(state.limitCalls[0]).toEqual([
      "social-post-feed:salted-profile-digest:nearby:camden",
      "social-post-feed:salted-profile-digest:nearby:camden",
      60,
      60_000,
    ]);
  });

  it.each(["following", "nearby&area=camden", "discover", "discover&tag=garden"])("preserves the %s scanned boundary when projection drops its final row", async lane => {
    const profile = __seedMemoryOwnedProfile("filteredtail", "owner-filtered-tail");
    __setMemoryProfileWithdrawn(profile.id, true);
    const scannedThrough = { id: "11111111-1111-4111-8111-111111111111", createdAt: "2026-11-16T12:00:00.123900Z" };
    state.feedPage = {
      posts: [{ ...scannedThrough, author: { handle: profile.handle }, venueId: null, venueProjected: false, photo: null }],
      nextCursor: "server-continuation", scannedThrough,
    };
    const response = await list(request(`/api/social/posts?lane=${lane}`));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ posts: [], nextCursor: "server-continuation", scannedThrough });
  });
  it("rate-limits verified feed reads before storage", async () => {
    state.limited = true;
    const response = await list(request("/api/social/posts?lane=discover"));
    expect(response.status).toBe(429);
    expect(state.calls).toEqual([]);
    expect(state.limitCalls[0]?.[0]).toBe(
      "social-post-feed:salted-profile-digest:discover:all",
    );
  });
  it("rejects an unlisted nearby area before storage", async () => {
    const response = await list(request("/api/social/posts?lane=nearby&area=not-a-place"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_AREA" });
    expect(state.calls).toEqual([]);
  });
  it("publishes a post without accepting author or raw storage fields", async () => {
    const response = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "public", body: "Hello",
      commentPolicy: "open", hashtags: [],
    }));
    expect(response.status).toBe(201);
    expect(JSON.stringify(await response.json())).not.toContain("account-a");
    expect(state.calls[0]?.name).toBe("create");
    expect(state.calls[0]?.args[0]).toEqual(actor);

    const forged = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "public", body: "Hello", commentPolicy: "open",
      authorProfileId: "forged", status: "visible", storageObjectKey: "secret/key",
    }));
    expect(forged.status).toBe(400);
    expect(state.calls).toHaveLength(1);
  });
  it("rejects caller-supplied media references", async () => {
    const response = await POST(request("/api/social/posts", "POST", {
      kind: "standard",
      visibility: "friends",
      body: "",
      commentPolicy: "open",
      photo: {
        mediaId: "11111111-1111-4111-8111-111111111111",
        altText: "A pub sign",
      },
    }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "INVALID_POST" });
  });
  it("canonicalises a public pub Venue and rejects a non-pub Venue", async () => {
    const response = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "public", body: "At the Venue",
      venueId: "venue-alias", commentPolicy: "open", hashtags: [],
    }));
    expect(response.status).toBe(201);
    expect(state.calls[0]?.args[1]).toMatchObject({ venueId: "venue-canonical" });
    await expect(response.json()).resolves.toMatchObject({
      post: { venueId: "venue-canonical", venueName: "The Venue", ownedByViewer: true },
    });

    state.calls = [];
    state.venueLookup = {
      status: "found",
      canonicalId: "bar-canonical",
      venue: { id: "bar-canonical", name: "A Bar", borough: "Camden", lat: 0, lng: 0, kind: "bar" },
    };
    const rejected = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "friends", body: "At the bar",
      venueId: "bar-alias", commentPolicy: "open", hashtags: [],
    }));
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({ code: "INVALID_VENUE" });
    expect(state.calls).toEqual([]);
  });
  it("accepts person and pub tags on a text-only post", async () => {
    const response = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "public", body: "At the pub", commentPolicy: "open",
      venueId: "venue-alias", tagHandles: ["bob"],
    }));
    expect(response.status).toBe(201);
    expect(state.calls[0]?.args[1]).toMatchObject({ venueId: "venue-canonical", photo: null });
    expect(state.calls[0]?.args[2]).toMatchObject({ tagHandles: ["bob"] });
  });
  it("accepts multipart photo create without caller media keys", async () => {
    const response = await POST(photoCreateRequest({
      kind: "standard",
      visibility: "friends",
      body: "",
      commentPolicy: "friends",
      photoAltText: "Friends outside a pub",
      tagHandles: ["bob"],
    }, "test-social-photo-key"));

    expect(response.status).toBe(201);
    expect(state.calls[0]).toEqual({
      name: "create",
      args: [
        actor,
        expect.objectContaining({
          body: "",
          photo: {
            mediaId: expect.any(String),
            altText: "Friends outside a pub",
          },
        }),
        {
          media: {
            mediaId: expect.any(String),
            objectKey: expect.stringMatching(/^social\/[0-9a-f-]+\/[0-9a-f-]+\/image\.jpg$/),
            sha256: "a".repeat(64),
            width: 640,
            height: 480,
            byteSize: 10,
          },
          tagHandles: ["bob"],
          idempotencyKey: "test-social-photo-key",
          requestDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        },
      ],
    });
    expect(JSON.stringify(state.calls[0])).not.toContain("normalised");
  });
  it.each(["sexual", "violence/graphic"])("refuses a primary photo flagged as %s before publication", async (category) => {
    // The photo policy requires an immediate refusal without creating or uploading a post.
    state.imageRefused = category === "sexual";
    state.graphicRefused = category === "violence/graphic";
    const response = await POST(photoCreateRequest({
      kind: "standard", visibility: "friends", body: "A night out",
      commentPolicy: "friends", photoAltText: "Friends outside a pub",
    }, "refused-primary-photo-key"));

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "IMAGE_REFUSED", error: "Choose a different image.", retryable: false });
    expect(state.calls).toEqual([]);
    expect(state.lastUploadedMediaId).toBeNull();
  });
  it("removes an uploaded object when atomic create fails", async () => {
    state.createError = new Error("database unavailable");
    const response = await POST(photoCreateRequest({
      kind: "standard",
      visibility: "friends",
      body: "Photo",
      commentPolicy: "friends",
      photoAltText: "A pub sign",
    }, "test-social-photo-key"));

    expect(response.status).toBe(503);
    expect(state.removedObjects).toEqual([
      expect.stringMatching(/^social\/[0-9a-f-]+\/[0-9a-f-]+\/image\.jpg$/),
    ]);
  });
  it("maps rejected create tags without disclosing validation details", async () => {
    state.createError = new Error("invalid Social tags");
    const response = await POST(photoCreateRequest({
      kind: "standard",
      visibility: "friends",
      body: "Photo",
      commentPolicy: "friends",
      photoAltText: "A pub sign",
      tagHandles: ["unknown"],
    }, "invalid-create-tags-key"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      code: "INVALID_TAGS",
      error: "Photo tags are not valid.",
      retryable: false,
    });
    expect(state.removedObjects).toHaveLength(1);
  });
  it("does not delete a winning replay photo after an idempotency conflict", async () => {
    state.createError = new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That post request key was already used for different content.");
    state.createWinnerMediaId = "uploaded";
    const form = new FormData();
    form.set("post", JSON.stringify({ kind: "standard", visibility: "friends", body: "Changed text", commentPolicy: "open", photoAltText: "Same photo" }));
    form.set("photo", new File([Buffer.from([0xff, 0xd8, 0xff])], "night.jpg", { type: "image/jpeg" }));
    const response = await POST(new Request("http://localhost/api/social/posts", { method: "POST", headers: { "Idempotency-Key": "same-photo-retry-key" }, body: form }));
    expect(response.status).toBe(409);
    expect(state.removedObjects).toEqual([]);
  });
  it("does not delete committed media when create commits before its response fails", async () => {
    state.createError = new Error("response lost after commit");
    state.createWinnerMediaId = "uploaded";
    const response = await POST(photoCreateRequest({
      kind: "standard", visibility: "private", body: "Committed", commentPolicy: "locked",
      photoAltText: "A committed photo",
    }, "commit-then-error-key"));

    expect(response.status).toBe(503);
    expect(state.removedObjects).toEqual([]);
    expect(state.createRequestReads).toBe(1);
  });
  it("reuses an exact photo replay without uploading again", async () => {
    const key = "exact-photo-retry-key";
    const mediaId = socialPhotoMediaId(actor.profileId, key, "a".repeat(64));
    const fields = { kind: "standard" as const, visibility: "friends" as const, body: "Same", area: null, venueId: null, hashtags: [], commentPolicy: "open" as const, photo: { mediaId, altText: "Same photo" }, nameHidden: false };
    state.createPrior = { digest: socialPostRequestDigest(fields, "a".repeat(64), []), mediaId };
    const form = new FormData();
    form.set("post", JSON.stringify({ kind: "standard", visibility: "friends", body: "Same", commentPolicy: "open", photoAltText: "Same photo" }));
    form.set("photo", new File([Buffer.from([0xff, 0xd8, 0xff])], "same.jpg", { type: "image/jpeg" }));
    const response = await POST(new Request("http://localhost/api/social/posts", { method: "POST", headers: { "Idempotency-Key": key }, body: form }));
    expect(response.status).toBe(201);
    expect(state.lastUploadedMediaId).toBeNull();
    expect((state.calls[0]?.args[1] as { photo: { mediaId: string } }).photo.mediaId).toBe(mediaId);
    expect(state.calls[0]?.args[2]).toMatchObject({ replayExistingMedia: true });
  });

  it("removes a losing different-photo upload after an idempotency conflict", async () => {
    state.createError = new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That post request key was already used for different content.");
    state.createWinnerMediaId = "99999999-9999-4999-8999-999999999999";
    const form = new FormData();
    form.set("post", JSON.stringify({ kind: "standard", visibility: "friends", body: "Changed", commentPolicy: "open", photoAltText: "Different photo" }));
    form.set("photo", new File([Buffer.from([0xff, 0xd8, 0xff])], "other.jpg", { type: "image/jpeg" }));
    const response = await POST(new Request("http://localhost/api/social/posts", { method: "POST", headers: { "Idempotency-Key": "different-photo-key" }, body: form }));
    expect(response.status).toBe(409);
    expect(state.removedObjects).toHaveLength(1);
  });

  it("rate-limits creation by stable profile authority", async () => {
    state.limited = true;
    const response = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "public", body: "Hello",
      commentPolicy: "open", hashtags: [],
    }));
    expect(response.status).toBe(429);
    expect(state.calls).toEqual([]);
    expect(JSON.stringify(state.limitCalls)).not.toContain("profile-a");
    expect(state.limitCalls[0]?.[0]).toBe("social-post-create:salted-profile-digest");
  });

  it("freezes creation before identity, limiting, or storage work", async () => {
    state.frozen = true;
    const response = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "public", body: "Hello",
      commentPolicy: "open", hashtags: [],
    }));
    expect(response.status).toBe(503);
    expect(state.accessCalls).toBe(0);
    expect(state.limitCalls).toEqual([]);
    expect(state.calls).toEqual([]);
  });
});

describe("/api/social/posts/[postId]", () => {
  it.each(["adult_check_required", "adult_check_failed", "onboarding_required"])("preserves the %s gate on shared-post refusals", async (gate) => {
    state.access = {
      ok: false, status: 403, code: "SOCIAL_ADULT_VERIFICATION_REQUIRED",
      error: "Adult verification is needed for Social.", gate,
    };
    const postId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const response = await read(request(`/api/social/posts/${postId}?view=shared`), { params: Promise.resolve({ postId }) });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "SOCIAL_ADULT_VERIFICATION_REQUIRED", details: { gate } });
    expect(state.calls).toEqual([]);
  });
  const postId = "11111111-1111-4111-8111-111111111111";
  const context = { params: Promise.resolve({ postId }) };

  it("rejects a non-UUID path before durable storage", async () => {
    const response = await read(request("/api/social/posts/not-a-uuid"), {
      params: Promise.resolve({ postId: "not-a-uuid" }),
    });
    expect(response.status).toBe(404);
    expect(state.calls).toEqual([]);
  });
  it("returns 404 for a post hidden by visibility or moderation", async () => {
    const response = await read(request("/api/social/posts/post-1"), context);
    expect(response.status).toBe(404);
    expect(state.calls).toEqual([
      { name: "read", args: [postId, actor] },
      { name: "readOwned", args: [postId, actor] },
    ]);
  });

  it("returns an owned pending outbox post for edit conflict recovery", async () => {
    state.ownedRead = {
      id: postId,
      body: "Latest pending words",
      moderationState: "pending",
      mutationVersion: 2,
      photo: null,
      venueId: null,
      venueName: null,
      venueProjected: false,
      ownedByViewer: true,
    };

    const response = await read(request(`/api/social/posts/${postId}`), context);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      post: {
        id: postId,
        body: "Latest pending words",
        moderationState: "pending",
        mutationVersion: 2,
        ownedByViewer: true,
      },
    });
  });

  it("projects approved photo tags on a direct post read", async () => {
    state.read = {
      id: postId,
      photo: { mediaId: "media-a", altText: "At the pub" },
      venueId: null,
      venueName: null,
      venueProjected: false,
      ownedByViewer: false,
    };
    state.approvedTags = new Map([[postId, [{ handle: "bob" }]]]);
    const response = await read(request(`/api/social/posts/${postId}`), context);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      post: { tags: [{ handle: "bob" }], photo: { tags: [{ handle: "bob" }] } },
    });
  });

  it("projects tags on a text-only direct post read", async () => {
    state.read = { id: postId, body: "Hello", photo: null, venueId: null, venueName: null, venueProjected: false, ownedByViewer: false };
    state.approvedTags = new Map([[postId, [{ handle: "bob" }]]]);
    const response = await read(request(`/api/social/posts/${postId}`), context);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ post: { tags: [{ handle: "bob" }] } });
  });

  it("keeps private and held posts out of the shared link but lets the owner open the gallery", async () => {
    const shared = request(`/api/social/posts/${postId}?view=shared`);
    state.ownedRead = { id: postId, body: "Held", moderationState: "pending", visibility: "private",
      photo: null, author: { handle: "alice" }, ownedByViewer: true };
    expect((await read(shared, context)).status).toBe(404);
    expect(state.calls).toEqual([{ name: "read", args: [postId, actor] }]);
    const gallery = request(`/api/social/posts/${postId}?view=gallery`);
    await expect((await read(gallery, context)).json()).resolves.toMatchObject({ post: { body: "Held" } });
    state.ownedRead = null;
    expect((await read(gallery, context)).status).toBe(404);
    state.read = { id: postId, body: "Private", moderationState: "approved", visibility: "private" };
    const response = await read(shared, context);
    expect(response.status).toBe(404);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.text()).not.toContain("Private");
  });

  it("lets an owner open a gallery when the held photo was projected out", async () => {
    const gallery = request(`/api/social/posts/${postId}?view=gallery`);
    state.read = { id: postId, body: "", photo: null, moderationState: "needs_review", ownedByViewer: true, author: { handle: "alice" } };
    expect((await read(gallery, context)).status).toBe(200);
    state.read = { id: postId, body: "", photo: null, moderationState: "needs_review", ownedByViewer: false, author: { handle: "alice" } };
    expect((await read(gallery, context)).status).toBe(404);
  });

  it("projects a shareable post only after the normal reader check", async () => {
    state.read = {
      id: postId,
      body: "Shared night",
      author: { handle: "alice" },
      moderationState: "approved",
      visibility: "friends",
      venueId: null,
      venueProjected: false,
      photo: null,
    };
    const response = await read(request(`/api/social/posts/${postId}?view=shared`), context);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ post: { id: postId, body: "Shared night" } });
  });

  it("edits through the stable internal actor and reuses strict validation", async () => {
    const response = await PATCH(request("/api/social/posts/post-1", "PATCH", {
      expectedMutationVersion: 4,
      body: "Changed",
    }), context);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      audit: { fromMutationVersion: 4, toMutationVersion: 5 },
    });
    expect(state.calls[0]).toEqual({
      name: "edit",
      args: [postId, actor, 4, { body: "Changed" }, true],
    });
  });

  it("edits existing photo alt text without accepting a client media reference", async () => {
    const response = await PATCH(request("/api/social/posts/post-1", "PATCH", {
      expectedMutationVersion: 4,
      photoAltText: "Corrected description",
    }), context);
    expect(response.status).toBe(200);
    expect(state.calls[0]).toEqual({
      name: "edit",
      args: [postId, actor, 4, {}, true, { existingPhotoAltText: "Corrected description" }],
    });
  });

  it("maps rejected edit tags and removes the unused upload", async () => {
    state.editError = new Error("invalid Social tags");
    const response = await PATCH(photoCreateRequest({
      expectedMutationVersion: 4, body: "Changed", photoAltText: "A pub sign", tagHandles: ["blocked"],
    }, "edit-photo-key", "PATCH"), context);

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({
      code: "INVALID_TAGS",
      error: "Photo tags are not valid.",
      retryable: false,
    });
    expect(state.removedObjects).toHaveLength(1);
  });

  it("refuses a flagged replacement photo before reserving or editing", async () => {
    state.imageRefused = true;
    const response = await PATCH(photoCreateRequest({
      expectedMutationVersion: 4, body: "Changed", photoAltText: "A pub sign",
    }, "edit-photo-key", "PATCH"), context);
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toMatchObject({ code: "IMAGE_REFUSED", error: "Choose a different image.", retryable: false });
    expect(state.calls).toEqual([]);
    expect(state.lastUploadedMediaId).toBeNull();
  });

  it("removes recoverably without a DELETE route or client status", async () => {
    const response = await PATCH(request("/api/social/posts/post-1", "PATCH", {
      action: "remove",
      expectedMutationVersion: 4,
    }), context);
    expect(response.status).toBe(400);
    const removed = await PATCH(new Request("http://localhost/api/social/posts/post-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "remove-post-key-1234" },
      body: JSON.stringify({ action: "remove", expectedMutationVersion: 4 }),
    }), context);
    expect(removed.status).toBe(200);
    expect(state.calls[0]).toEqual({ name: "remove", args: [postId, actor, 4, "remove-post-key-1234"] });
  });

  it("returns conflict when a remove request key belongs to another post", async () => {
    state.removeError = new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That removal key belongs to another post.");
    const response = await PATCH(new Request("http://localhost/api/social/posts/post-1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", "Idempotency-Key": "cross-post-remove-key" },
      body: JSON.stringify({ action: "remove", expectedMutationVersion: 4 }),
    }), context);

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
  });

  it("rate-limits item changes by stable profile authority", async () => {
    state.limited = true;
    const response = await PATCH(request("/api/social/posts/post-1", "PATCH", {
      expectedMutationVersion: 0,
      body: "Changed",
    }), context);
    expect(response.status).toBe(429);
    expect(state.calls).toEqual([]);
    expect(JSON.stringify(state.limitCalls)).not.toContain("profile-a");
    expect(state.limitCalls[0]?.[0]).toBe("social-post-edit:salted-profile-digest");
  });

  it("freezes edits and removals before identity, limiting, or storage work", async () => {
    state.frozen = true;
    const edited = await PATCH(request("/api/social/posts/post-1", "PATCH", {
      expectedMutationVersion: 0,
      body: "Changed",
    }), context);
    const removed = await PATCH(request("/api/social/posts/post-1", "PATCH", {
      action: "remove",
    }), context);
    expect([edited.status, removed.status]).toEqual([503, 503]);
    expect(state.accessCalls).toBe(0);
    expect(state.limitCalls).toEqual([]);
    expect(state.calls).toEqual([]);
  });
});

describe("/api/social/posts reviews and videos", () => {
  it("attaches the author's own score to a post that names a pub", async () => {
    const response = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "friends", body: "Proper pint", commentPolicy: "open",
      venueId: "venue-a", reviewRating: 4.5,
    }));
    expect(response.status).toBe(201);
    expect((await response.json()).post.review).toEqual({ rating: 4.5 });
  });

  it("refuses a score off the scale before anything is stored", async () => {
    const response = await POST(request("/api/social/posts", "POST", {
      kind: "standard", visibility: "friends", body: "Proper pint", commentPolicy: "open",
      venueId: "venue-a", reviewRating: 6,
    }));
    expect(response.status).toBe(400);
    expect(state.calls).toHaveLength(0);
  });
});

describe("/api/social/posts/[postId]/photos", () => {
  const POST_ID = "11111111-1111-4111-8111-111111111111";

  function photoRequest(fields: Record<string, string | File>): Request {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.set(key, value);
    return new Request(`http://localhost/api/social/posts/${POST_ID}/photos`, { method: "POST", body: form });
  }

  it("adds photo 2 to the caller's own post that has a first photo", async () => {
    const { POST: addPhoto } = await import("@/app/api/social/posts/[postId]/photos/route");
    state.ownedRead = { id: POST_ID, ownedByViewer: true, photo: { mediaId: "m-1", altText: "Front bar" } };
    const response = await addPhoto(
      photoRequest({ photo: new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" }), altText: "The snug", slot: "2" }),
      { params: Promise.resolve({ postId: POST_ID }) },
    );
    expect(response.status).toBe(201);
    expect((await response.json()).photo).toMatchObject({ slot: 2, altText: "The snug", moderationState: "approved" });
  });

  it("refuses a flagged extra photo before attaching it", async () => {
    const { POST: addPhoto } = await import("@/app/api/social/posts/[postId]/photos/route");
    state.ownedRead = { id: POST_ID, ownedByViewer: true, photo: { mediaId: "m-1", altText: "Front bar" } };
    state.imageRefused = true;
    const response = await addPhoto(photoRequest({
      photo: new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" }),
      altText: "The snug",
      slot: "3",
    }), { params: Promise.resolve({ postId: POST_ID }) });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "IMAGE_REFUSED" });
    state.imageRefused = false;
    const retry = await addPhoto(photoRequest({
      photo: new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" }),
      altText: "The snug",
      slot: "3",
    }), { params: Promise.resolve({ postId: POST_ID }) });
    expect(retry.status).toBe(201);
  });

  it("refuses a post without a first photo, a stranger's post, a bad slot and a missing description", async () => {
    const { POST: addPhoto } = await import("@/app/api/social/posts/[postId]/photos/route");
    const file = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], "a.jpg", { type: "image/jpeg" });
    const context = { params: Promise.resolve({ postId: POST_ID }) };
    state.ownedRead = { id: POST_ID, ownedByViewer: true, photo: null };
    expect((await addPhoto(photoRequest({ photo: file(), altText: "x", slot: "3" }), context)).status).toBe(409);
    state.ownedRead = null;
    expect((await addPhoto(photoRequest({ photo: file(), altText: "x", slot: "3" }), { params: Promise.resolve({ postId: POST_ID }) })).status).toBe(404);
    state.ownedRead = { id: POST_ID, ownedByViewer: true, photo: { mediaId: "m-1", altText: "Front bar" } };
    expect((await addPhoto(photoRequest({ photo: file(), altText: "x", slot: "5" }), { params: Promise.resolve({ postId: POST_ID }) })).status).toBe(400);
    expect((await addPhoto(photoRequest({ photo: file(), altText: "  ", slot: "3" }), { params: Promise.resolve({ postId: POST_ID }) })).status).toBe(400);
  });
});
