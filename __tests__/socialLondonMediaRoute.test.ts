import { beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ open: true, eligible: false, approved: true }));
vi.mock("@/lib/socialAccessServer", () => ({ requireVerifiedSocialActor: async () => ({ ok: false }) }));
vi.mock("@/lib/socialLondonLane.server", () => ({ socialLondonLaneOpen: () => state.open }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/socialPostStore", () => ({
  SIGNED_OUT_MEDIA_READER: { profileId: null },
  socialPostStore: () => ({ londonLaneHasPost: async () => state.eligible }),
}));
vi.mock("@/lib/socialPostExtraPhotoStore", () => ({
  socialPostExtraPhotoStore: () => ({
    approvedPostId: async () => state.approved ? POST : null,
    read: async () => ({ bytes: Buffer.from("photo"), contentType: "image/jpeg" }),
  }),
}));
vi.mock("@/lib/socialPostVideoStore", () => ({
  socialPostVideoStore: () => ({
    playback: async () => state.approved ? { bytes: new Uint8Array([1, 2]), contentType: "video/mp4" } : null,
    poster: async () => state.approved ? { bytes: new Uint8Array([3]).buffer } : null,
  }),
}));
import { GET as photo } from "@/app/api/social/photos/[mediaId]/route";
import { GET as video } from "@/app/api/social/videos/[postId]/route";

const POST = "11111111-1111-4111-8111-111111111111";
const MEDIA = "22222222-2222-4222-8222-222222222222";
const request = (path: string) => new Request(`https://example.test${path}`);
beforeEach(() => { state.open = true; state.eligible = false; state.approved = true; });

it("serves approved media only while its post belongs to the open London lane", async () => {
  const image = () => photo(request("/photo"), { params: Promise.resolve({ mediaId: MEDIA }) });
  const clip = () => video(request("/video"), { params: Promise.resolve({ postId: POST }) });
  expect((await image()).status).toBe(404);
  expect((await clip()).status).toBe(404);
  state.eligible = true;
  expect((await image()).status).toBe(200);
  expect((await clip()).status).toBe(200);
  state.approved = false;
  expect((await image()).status).toBe(404);
  expect((await clip()).status).toBe(404);
  state.open = false;
  expect((await image()).status).toBe(404);
  expect((await clip()).status).toBe(404);
});
