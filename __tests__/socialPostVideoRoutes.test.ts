import { readFileSync } from "node:fs";

import { expect, it, vi } from "vitest";

import type { SocialPostActor } from "@/lib/socialPostStore";
import type { SocialPostDTO } from "@/lib/socialPosts";

const state = vi.hoisted(() => ({ actor: null as SocialPostActor | null, readable: null as SocialPostDTO | null, outbox: [] as SocialPostDTO[] }));

vi.mock("@/lib/socialPostModeration", async (original) => ({
  ...await original<typeof import("@/lib/socialPostModeration")>(),
  checkSocialImage: async () => {},
}));

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: async () => ({ ok: true, actor: state.actor }),
}));
vi.mock("@/lib/pintDrops", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/pintDrops")>(),
  isLimited: async () => false,
}));
vi.mock("@/lib/socialPostStore", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/socialPostStore")>();
  const store = original.createMemorySocialPostStore();
  return {
    ...original,
    socialPostStore: () => ({ ...store, read: async () => state.readable }),
  };
});

vi.mock("@/lib/socialPostConsentStore", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/socialPostConsentStore")>(),
  socialPostConsentStore: { outbox: async () => ({ posts: state.outbox, nextCursor: null }) },
}));

import { POST as reviewVideo } from "@/app/api/admin/social-videos/route";

import { GET as getOutbox } from "@/app/api/social/outbox/route";
import { POST as publish } from "@/app/api/social/posts/route";
import { GET as getPost, PATCH as editPost } from "@/app/api/social/posts/[postId]/route";
import { GET as getVideoAsset } from "@/app/api/social/videos/[postId]/route";
import { memoryVideoUploadReceiver } from "@/lib/socialPostVideoStore";

const author = { accountId: "account-a", profileId: "profile-a", handle: "alice" };
const reader = { accountId: "account-b", profileId: "profile-b", handle: "bob" };
const fixture = (name: string) => readFileSync(new URL(`./fixtures/social-video/${name}`, import.meta.url));

function videoRequest(uploadId: string): Request {
  const form = new FormData();
  form.set("post", JSON.stringify({
    kind: "standard", visibility: "friends", body: "", commentPolicy: "open",
    videoUploadId: uploadId, videoDurationSeconds: 8,
  }));
  form.set("poster", new File([fixture("poster.jpg")], "poster.jpg", { type: "image/jpeg" }));
  for (let i = 0; i < 4; i += 1) form.append("frame", new File([fixture("poster.jpg")], `frame-${i}.jpg`, { type: "image/jpeg" }));
  return new Request("http://localhost/api/social/posts", {
    method: "POST",
    headers: { "Idempotency-Key": "test-social-video-post-key" },
    body: form,
  });
}

it("publishes a valid clip at once and keeps media behind post access", async () => {
  state.actor = author;
  const store = memoryVideoUploadReceiver();
  if (!store) throw new Error("Missing keyless video store.");
  const pending = await store.createUpload(author, "video/mp4", 64);
  expect((await publish(videoRequest(pending.uploadId))).status).toBe(409);
  await store.receiveUpload(author, pending.uploadId, new Uint8Array(32).fill(0xff));
  expect((await publish(videoRequest(pending.uploadId))).status).toBe(400);

  const clip = fixture("tagged.mp4");
  const upload = await store.createUpload(author, "video/mp4", clip.byteLength);
  await store.receiveUpload(author, upload.uploadId, clip);
  const posted = await publish(videoRequest(upload.uploadId));
  expect(posted.status).toBe(201);
  const { post } = await posted.json();
  expect(post.body).toBe("");
  expect(post.video).toMatchObject({ reviewState: "approved", posterUrl: `/api/social/videos/${post.id}?asset=poster` });
  expect(post.video.durationSeconds).toBeCloseTo(1, 1);
  expect((await (await publish(videoRequest(upload.uploadId))).json()).post.id).toBe(post.id);

  const request = (path: string) => new Request(`http://localhost${path}`);
  const context = { params: Promise.resolve({ postId: post.id }) };
  state.outbox = [{ ...post, video: undefined }];
  const outbox = await getOutbox(request("/api/social/outbox"));
  expect(outbox.status).toBe(200);
  const { posts: [owned] } = await outbox.json();
  expect(owned).toMatchObject({ body: "", video: { reviewState: "approved", posterUrl: post.video.posterUrl } });
  state.outbox = [{ ...post, video: undefined, moderationState: "needs_review", status: "removed" } as SocialPostDTO];
  expect((await (await getOutbox(request("/api/social/outbox"))).json()).posts[0])
    .toMatchObject({ status: "removed", video: { reviewState: "approved" } });
  const edited = await editPost(new Request(`http://localhost/api/social/posts/${post.id}`, {
    method: "PATCH", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ expectedMutationVersion: owned.mutationVersion, body: "", visibility: "public" }),
  }), context);
  expect(edited.status).toBe(200);
  const { post: editedPost } = await edited.json();
  expect(editedPost).toMatchObject({ body: "", visibility: "public", video: { reviewState: "approved" } });

  const cover = () => getVideoAsset(request(post.video.posterUrl), context);
  expect((await cover()).status).toBe(404);
  state.readable = { ...editedPost, video: undefined, moderationState: "approved" };
  expect((await cover()).headers.get("Content-Type")).toBe("image/jpeg");
  const own = await getPost(request(`/api/social/posts/${post.id}`), context);
  expect((await own.json()).post.video).toMatchObject({ reviewState: "approved", posterUrl: post.video.posterUrl });

  state.actor = reader;
  const shared = await getPost(request(`/api/social/posts/${post.id}?view=shared`), context);
  expect(shared.status).toBe(200);
  expect((await shared.json()).post.video).toMatchObject({ reviewState: "approved", posterUrl: post.video.posterUrl });
  expect((await cover()).headers.get("Content-Type")).toBe("image/jpeg");
});

it("requires the report revision for story takedown decisions", async () => {
  for (const decision of ["approved", "rejected"]) {
    for (const expectedRevision of [undefined, null, -1, 1.5, "0"]) {
      const response = await reviewVideo(new Request("http://localhost/api/admin/social-videos", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ storyId: "10000000-0000-4000-8000-000000000001", decision, expectedRevision }),
      }));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: "INVALID_REQUEST" });
    }
  }
});

it("refuses story removal without an illegal-content category", async () => {
  for (const category of [undefined, "spam", "other"]) {
    const response = await reviewVideo(new Request("http://localhost/api/admin/social-videos", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ storyId: "10000000-0000-4000-8000-000000000001", decision: "rejected", expectedRevision: 0, category }),
    }));
    expect(response.status).toBe(400);
  }
});
