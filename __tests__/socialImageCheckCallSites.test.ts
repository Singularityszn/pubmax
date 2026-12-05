import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  writes: [] as string[],
  completions: [] as string[],
  reservation: null as null | { id: string; request_digest: string; state: string; created_at: string },
}));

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

vi.mock("@/lib/socialPostVideoStore", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/socialPostVideoStore")>(),
  prepareSocialStoryClip: async () => ({ bytes: new Uint8Array([1, 2, 3]), durationSeconds: 1 }),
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
      storage: { from: () => ({ exists: async () => ({ data: true }), upload: async () => ({ error: null }) }) },
      rpc: async (name: string, args: { p_state?: string; p_upload?: string | null }) => {
        if (name === "read_social_stories") return { data: [], error: null };
        state.writes.push(name);
        if (name !== "complete_social_story_upload") return { data: true, error: null };
        state.completions.push(String(args.p_state));
        // The function before migration 0303 completes a video story only as 'pending'.
        return { data: !(args.p_upload && args.p_state === "approved"), error: null };
      },
    };
  },
}));

import { createSocialStory } from "@/lib/socialStoryStore.server";
import { crosspostVenuePhotoToFeed } from "@/lib/venuePhotoCrosspost.server";

const actor = { accountId: "account-a", profileId: "profile-a", handle: "alice" };
const photo = () => new File([Buffer.from([0xff, 0xd8, 0xff])], "night.jpg", { type: "image/jpeg" });

beforeEach(() => {
  state.writes = [];
  state.completions = [];
  state.reservation = null;
});

describe("Social photo publication", () => {
  it("publishes a story photo without an automated content check", async () => {
    const story = { id: "11111111-1111-4111-8111-111111111111", caption: "Out", venueId: null, photo: photo(), uploadId: null };
    await createSocialStory(actor, story);
    expect(state.writes).toEqual(["reserve-story", "upload-story", "complete_social_story_upload"]);
  });

  it("completes a video story on a database that migration 0303 has not reached", async () => {
    const story = { id: "22222222-2222-4222-8222-222222222222", caption: "Out", venueId: null, photo: null, uploadId: "33333333-3333-4333-8333-333333333333" };
    await createSocialStory(actor, story);
    expect(state.completions).toEqual(["approved", "pending"]);
  });

  it("publishes a wall photo crosspost without an automated content check", async () => {
    const result = await crosspostVenuePhotoToFeed(new Request("http://localhost/api/venue-photos"), {
      caption: "Front bar", venueId: "venue-1", photo: photo(), idempotencyKey: "wall-photo-key", authorProfileId: actor.profileId,
    }, { resolveActor: async () => ({ ok: true, actor }) });
    expect(result).toEqual({ state: "posted", postId: "post-1" });
    expect(state.writes).toEqual(["reserve-photo", "upload-photo", "create-post"]);
  });
});
