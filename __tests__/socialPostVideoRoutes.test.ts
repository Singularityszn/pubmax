import { readFileSync } from "node:fs";

import { expect, it, vi } from "vitest";

import type { SocialPostActor } from "@/lib/socialPostStore";
import type { SocialPostDTO } from "@/lib/socialPosts";

const state = vi.hoisted(() => ({ actor: null as SocialPostActor | null, readable: null as SocialPostDTO | null }));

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

import { POST as publish } from "@/app/api/social/posts/route";
import { GET as getPost } from "@/app/api/social/posts/[postId]/route";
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
  return new Request("http://localhost/api/social/posts", {
    method: "POST",
    headers: { "Idempotency-Key": "test-social-video-post-key" },
    body: form,
  });
}

it("publishes one checked clip and keeps its cover and shared post behind access and approval", async () => {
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
  expect(post.video).toMatchObject({ reviewState: "held", posterUrl: `/api/social/videos/${post.id}?asset=poster` });
  expect(post.video.durationSeconds).toBeCloseTo(1, 1);
  expect((await (await publish(videoRequest(upload.uploadId))).json()).post.id).toBe(post.id);

  const request = (path: string) => new Request(`http://localhost${path}`);
  const context = { params: Promise.resolve({ postId: post.id }) };
  const cover = () => getVideoAsset(request(post.video.posterUrl), context);
  expect((await cover()).status).toBe(404);
  state.readable = { ...post, video: undefined, moderationState: "approved" };
  expect((await cover()).headers.get("Content-Type")).toBe("image/jpeg");
  const own = await getPost(request(`/api/social/posts/${post.id}`), context);
  expect((await own.json()).post.video).toMatchObject({ reviewState: "held", posterUrl: post.video.posterUrl });

  state.actor = reader;
  expect((await cover()).status).toBe(404);
  const shared = () => getPost(request(`/api/social/posts/${post.id}?view=shared`), context);
  expect((await shared()).status).toBe(404);
  expect(await store.review(post.id, "approved")).toBe(true);
  const approved = await shared();
  expect(approved.status).toBe(200);
  expect((await approved.json()).post.video).toMatchObject({ reviewState: "approved", posterUrl: post.video.posterUrl });
});
