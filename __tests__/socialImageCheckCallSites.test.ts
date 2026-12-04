import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  flagged: false,
  writes: [] as string[],
  reservation: null as null | { id: string; request_digest: string; state: string; created_at: string },
}));

vi.mock("@/lib/socialPostModeration", async (original) => {
  const actual = await original<typeof import("@/lib/socialPostModeration")>();
  return {
    ...actual,
    checkSocialImage: (bytes: Buffer) => actual.checkSocialImage(bytes, {
      apiKey: "test-key",
      fetcher: async () => Response.json({ results: [{ categories: { sexual: state.flagged, "sexual/minors": false, "violence/graphic": false, "illicit/violent": false } }] }),
    }),
  };
});

vi.mock("@/lib/socialPostMedia.server", () => ({
  prepareSocialPhoto: async () => ({
    bytes: Buffer.from("normalised"), contentType: "image/jpeg",
    width: 640, height: 480, byteSize: 10, sha256: "a".repeat(64),
  }),
  reserveSocialPhotoUpload: async (_owner: string, prepared: Record<string, unknown>, mediaId: string) => {
    state.writes.push("reserve-photo");
    return { ...prepared, mediaId, generation: "generation-1", objectKey: `social/${mediaId}/generation-1/image.jpg` };
  },
  uploadPreparedSocialPhoto: async (_owner: string, prepared: Record<string, unknown>, _storage: unknown, mediaId: string, objectKey: string, generation: string) => {
    state.writes.push("upload-photo");
    return { ...prepared, mediaId, objectKey, generation };
  },
  reconcileSocialPhotoUpload: async () => {
    state.writes.push("reconcile-photo");
    return true;
  },
}));

vi.mock("@/lib/socialPostStore", () => ({
  socialPostStore: () => ({
    create: async () => {
      state.writes.push("create-post");
      return { id: "post-1" };
    },
  }),
}));

vi.mock("@/lib/uploadedImage.server", () => ({
  uploadUploadedImageObject: async () => {
    state.writes.push("upload-story");
    return null;
  },
}));

vi.mock("@/lib/storeBackend", () => ({
  admin: () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({ data: state.reservation, error: null }),
      upsert: async (row: { request_digest: string }) => {
        state.writes.push("reserve-story");
        state.reservation = { id: "story-1", request_digest: row.request_digest, state: "uploading", created_at: new Date().toISOString() };
        return { error: null };
      },
    };
    return {
      from: () => query,
      storage: { from: () => ({ exists: async () => ({ data: true }) }) },
      rpc: async (name: string) => {
        if (name === "read_social_stories") return { data: [], error: null };
        state.writes.push(name);
        return { data: true, error: null };
      },
    };
  },
}));

import { createSocialStory } from "@/lib/socialStoryStore.server";
import { crosspostVenuePhotoToFeed } from "@/lib/venuePhotoCrosspost.server";

const actor = { accountId: "account-a", profileId: "profile-a", handle: "alice" };
const photo = () => new File([Buffer.from([0xff, 0xd8, 0xff])], "night.jpg", { type: "image/jpeg" });

beforeEach(() => {
  state.flagged = false;
  state.writes = [];
  state.reservation = null;
});

describe("synchronous Social image check", () => {
  it("refuses a flagged story photo before reserving or uploading it", async () => {
    state.flagged = true;
    const story = { id: "11111111-1111-4111-8111-111111111111", caption: "Out", venueId: null, photo: photo(), uploadId: null };
    await expect(createSocialStory(actor, story)).rejects.toMatchObject({ code: "IMAGE_REFUSED" });
    expect(state.writes).toEqual([]);

    state.flagged = false;
    await createSocialStory(actor, story);
    expect(state.writes).toEqual(["reserve-story", "upload-story", "complete_social_story_upload"]);
  });

  it("refuses a flagged wall photo crosspost before reserving or posting it", async () => {
    const crosspost = () => crosspostVenuePhotoToFeed(new Request("http://localhost/api/venue-photos"), {
      caption: "Front bar", venueId: "venue-1", photo: photo(), idempotencyKey: "wall-photo-key", authorProfileId: actor.profileId,
    }, { resolveActor: async () => ({ ok: true, actor }) });
    state.flagged = true;
    await expect(crosspost()).resolves.toEqual({ state: "unavailable" });
    expect(state.writes).toEqual([]);

    state.flagged = false;
    await expect(crosspost()).resolves.toEqual({ state: "posted", postId: "post-1" });
    expect(state.writes).toEqual(["reserve-photo", "upload-photo", "create-post"]);
  });
});
