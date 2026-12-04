import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

// A person's posts on their own profile (launch review 2026-10-30, item 9),
// and the Across-town tag filter. The real in-memory stores carry the posts,
// the follows and the blocks; only Social access is set by hand, because it is
// the verified viewer the read is about.
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(),
  isSupabaseConfigured: () => false,
}));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

type Viewer = { accountId: string; profileId: string; handle: string };
const access = vi.hoisted(() => ({ viewer: null as Viewer | null }));
vi.mock("@/lib/socialAccessServer", () => ({
  requireVerifiedSocialActor: async () => access.viewer
    ? { ok: true, actor: access.viewer, authUserId: `auth-${access.viewer.handle}` }
    : { ok: false, status: 401, code: "SOCIAL_SIGN_IN_REQUIRED", error: "Sign in to use Social." },
}));

import { GET } from "@/app/api/social/posts/route";
import { __setMemoryAuthUserBanned, __setMemoryProfileWithdrawn } from "@/lib/accountPublicAccess.server";
import { followStore } from "@/lib/followStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __seedMemoryOwnedProfile, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { setSocialMemoryBlock } from "@/lib/socialBlockMemory";
import { socialPostStore } from "@/lib/socialPostStore";
import { socialPostExtraPhotoStore } from "@/lib/socialPostExtraPhotoStore";
import { memoryVideoUploadReceiver, socialPostVideoStore } from "@/lib/socialPostVideoStore";
import * as imageCheck from "@/lib/socialPostModeration";
import { validateSocialPostCreate, type SocialPostDTO } from "@/lib/socialPosts";

const people: Record<string, ProfileRecord> = {};

function actor(handle: string): Viewer {
  const profile = people[handle];
  if (!profile) throw new Error(`no ${handle}`);
  return { accountId: `user-${handle}`, profileId: profile.id, handle: profile.handle };
}

function fields(overrides: Record<string, unknown>) {
  const result = validateSocialPostCreate({
    kind: "standard",
    visibility: "public",
    body: "A post",
    area: null,
    hashtags: [],
    commentPolicy: "open",
    ...overrides,
  });
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

async function read(query: string): Promise<{ status: number; body: { posts?: SocialPostDTO[]; totalCount?: number; nextCursor?: string | null; status?: string; code?: string } }> {
  const res = await GET(new Request(`http://localhost/api/social/posts?${query}`));
  return { status: res.status, body: await res.json() };
}

async function authorBodies(viewer: string | null, author = "ownerpa"): Promise<string[]> {
  access.viewer = viewer ? actor(viewer) : null;
  const { status, body } = await read(`author=${author}`);
  expect(status).toBe(200);
  return (body.posts ?? []).map((post) => post.body).sort();
}

beforeAll(async () => {
  for (const handle of ["ownerpa", "mutualpa", "strangerpa", "blockedpa", "taggerpa"]) {
    people[handle] = __seedMemoryOwnedProfile(handle, `auth-${handle}`);
  }
  await followStore().follow("ownerpa", "mutualpa");
  await followStore().follow("mutualpa", "ownerpa");
  // A one-way follow is not a mutual.
  await followStore().follow("strangerpa", "ownerpa");
  setSocialMemoryBlock(actor("ownerpa").profileId, actor("blockedpa").profileId, true);

  const store = socialPostStore();
  const owner = actor("ownerpa");
  await store.create(owner, fields({ body: "public one" }));
  await store.create(owner, fields({ body: "friends one", visibility: "friends" }));
  await store.create(owner, fields({ body: "private one", visibility: "private" }));
  await store.create(owner, fields({ body: "hidden name one", nameHidden: true }), {
    idempotencyKey: "hidden-name-key-1234",
  });

  const tagger = actor("taggerpa");
  await store.create(tagger, fields({ body: "camden pint", hashtags: ["Camden"] }));
  await store.create(tagger, fields({ body: "soho pint", hashtags: ["soho"] }));
});

beforeEach(() => {
  __resetPintDrops();
  access.viewer = null;
});

describe("GET /api/social/posts?author= : the visibility matrix", () => {
  it.each([
    ["ownerpa", "ownerpa", 4],
    ["mutualpa", "ownerpa", 2],
    ["strangerpa", "ownerpa", 1],
    ["blockedpa", "ownerpa", 0],
    ["ownerpa", "blockedpa", 0],
  ] as const)("counts all readable rows for %s reading %s", async (viewer, author, total) => {
    access.viewer = actor(viewer);
    const { status, body } = await read(`author=${author}&limit=1`);
    expect(status).toBe(200);
    expect(body.totalCount).toBe(total);
  });
  it("refuses a signed-out reader the same way the lanes do", async () => {
    access.viewer = null;
    const { status, body } = await read("author=ownerpa");
    expect(status).toBe(401);
    expect(body.code).toBe("SOCIAL_SIGN_IN_REQUIRED");
  });

  it("shows a non-mutual reader the public posts only", async () => {
    expect(await authorBodies("strangerpa")).toEqual(["public one"]);
  });

  it("shows a mutual follow the friends posts too", async () => {
    expect(await authorBodies("mutualpa")).toEqual(["friends one", "public one"]);
  });

  it("shows the owner all of their posts, including private and hidden-name posts", async () => {
    expect(await authorBodies("ownerpa")).toEqual([
      "friends one",
      "hidden name one",
      "private one",
      "public one",
    ]);
  });

  it("never lists a hidden-name post under the author's name to anybody else", async () => {
    for (const viewer of ["mutualpa", "strangerpa"]) {
      expect(await authorBodies(viewer)).not.toContain("hidden name one");
    }
  });

  it("reads as empty across a block, in either direction", async () => {
    expect(await authorBodies("blockedpa")).toEqual([]);
    access.viewer = actor("ownerpa");
    expect(await authorBodies("ownerpa", "blockedpa")).toEqual([]);
  });

  it("pages the same way as the feed", async () => {
    access.viewer = actor("ownerpa");
    const first = await read("author=ownerpa&limit=2");
    expect(first.body.totalCount).toBe(4);
    expect(first.body.posts).toHaveLength(2);
    expect(typeof first.body.nextCursor).toBe("string");
    const seen = new Set((first.body.posts ?? []).map((post) => post.id));
    let cursor = first.body.nextCursor;
    while (cursor) {
      const next = await read(`author=ownerpa&limit=2&cursor=${encodeURIComponent(cursor)}`);
      expect(next.status).toBe(200);
      expect(next.body.totalCount).toBeUndefined();
      for (const post of next.body.posts ?? []) {
        expect(seen.has(post.id)).toBe(false);
        seen.add(post.id);
      }
      cursor = next.body.nextCursor;
    }
    expect(seen.size).toBe(4);
  });

  it("answers 404 for a handle nobody holds", async () => {
    access.viewer = actor("strangerpa");
    expect((await read("author=nobodyhere")).status).toBe(404);
  });

  it.each([
    ["suspended", "strangerpa"], ["suspended", "mutualpa"], ["suspended", "ownerpa"],
    ["banned", "strangerpa"], ["banned", "mutualpa"], ["banned", "ownerpa"],
  ] as const)("hides posts and totals for a %s author from %s", async (withdrawal, viewer) => {
    access.viewer = actor(viewer);
    const visible = await read("author=ownerpa&limit=1");
    expect(visible.body.posts).toHaveLength(1);
    expect(visible.body.totalCount).toBeGreaterThan(0);
    const missing = await read("author=nobodyhere");
    const withdraw = (value: boolean) => withdrawal === "suspended"
      ? __setMemoryProfileWithdrawn(people.ownerpa!.id, value)
      : __setMemoryAuthUserBanned("auth-ownerpa", value);
    withdraw(true);
    try {
      const queries = ["author=ownerpa&limit=1"];
      if (visible.body.nextCursor) queries.push(`author=ownerpa&cursor=${encodeURIComponent(visible.body.nextCursor)}`);
      for (const query of queries) {
        const unavailable = await read(query);
        expect(unavailable).toEqual(missing);
        expect(unavailable.status).toBe(404);
        expect(unavailable.body.posts).toBeUndefined();
        expect(unavailable.body.totalCount).toBeUndefined();
      }
    } finally {
      withdraw(false);
    }
  });
});

describe("GET /api/social/posts?author= : private profiles", () => {
  beforeEach(async () => {
    await profileStore().update("ownerpa", { visibility: "private" });
  });

  afterEach(async () => {
    await profileStore().update("ownerpa", { visibility: "public" });
  });

  it("lists a private profile's posts to its authenticated owner", async () => {
    expect(await authorBodies("ownerpa")).toEqual([
      "friends one", "hidden name one", "private one", "public one",
    ]);
    expect((await read("author=ownerpa&limit=1")).body.totalCount).toBe(4);
  });

  it("lists a private profile's posts to an authenticated mutual reader", async () => {
    expect(await authorBodies("mutualpa")).toEqual(["friends one", "public one"]);
    expect((await read("author=ownerpa&limit=1")).body.totalCount).toBe(2);
  });

  it.each(["neither", "viewer-to-owner", "owner-to-viewer"])("denies private posts without mutual follows: %s", async (direction) => {
    const viewer = `quiet_${direction.replaceAll("-", "_")}`;
    people[viewer] = __seedMemoryOwnedProfile(viewer, `auth-${viewer}`);
    if (direction === "viewer-to-owner") await followStore().follow(viewer, "ownerpa");
    if (direction === "owner-to-viewer") await followStore().follow("ownerpa", viewer);
    access.viewer = actor(viewer);

    const { status, body } = await read("author=ownerpa");

    expect(status).toBe(404);
    expect(body.posts).toBeUndefined();
    expect(body.totalCount).toBeUndefined();
    expect(JSON.stringify(body)).not.toContain("ownerpa");
  });
});

describe("author count and media readability before pagination", () => {
  it("includes gallery-only posts in author feeds and counts", async () => {
    people.gallerypa = __seedMemoryOwnedProfile("gallerypa", "auth-gallerypa");
    const owner = actor("gallerypa");
    const post = await socialPostStore().create(owner, { ...fields({}), body: "" });
    await socialPostExtraPhotoStore().attach(owner, post.id, 2, {
      bytes: Buffer.from("jpeg"), contentType: "image/jpeg", width: 1, height: 1,
      byteSize: 4, sha256: "a".repeat(64),
    }, "Gallery photo");

    for (const viewer of [owner, actor("strangerpa")]) {
      access.viewer = viewer;
      const result = await read("author=gallerypa&limit=1");
      expect(result.status).toBe(200);
      expect(result.body.totalCount).toBe(1);
      expect(result.body.posts?.map((item) => item.id)).toEqual([post.id]);
      expect(result.body.posts?.[0]?.extraPhotos).toHaveLength(1);
    }
  });

  it("counts immediately published clips before paginating", async () => {
    people.mediapa = __seedMemoryOwnedProfile("mediapa", "auth-mediapa");
    const owner = actor("mediapa");
    const store = socialPostStore();
    const videos = socialPostVideoStore();
    const clips: string[] = [];
    const bytes = readFileSync(new URL("./fixtures/social-video/tagged.mp4", import.meta.url));
    const poster = new File([readFileSync(new URL("./fixtures/social-video/poster.jpg", import.meta.url))], "poster.jpg", { type: "image/jpeg" });
    const check = vi.spyOn(imageCheck, "checkSocialImage").mockResolvedValue();
    const receiver = memoryVideoUploadReceiver();
    if (!receiver) throw new Error("Missing video upload receiver");
    for (const body of ["", "", "A caption remains readable"]) {
      const upload = await videos.createUpload(owner, "video/mp4", bytes.length);
      await receiver.receiveUpload(owner, upload.uploadId, bytes);
      const clip = await videos.prepareClip(owner, upload.uploadId, poster, [poster, poster, poster, poster]);
      const post = await store.create(owner, { ...fields({}), body }, {
        idempotencyKey: upload.uploadId,
        requestDigest: upload.uploadId,
        video: { uploadId: upload.uploadId, ...clip },
      });
      clips.push(post.id);
    }
    check.mockRestore();
    access.viewer = actor("strangerpa");
    const first = await read("author=mediapa&limit=2");
    expect(first.body.totalCount).toBe(3);
    expect(first.body.posts).toHaveLength(2);
    const next = await read(`author=mediapa&limit=1&cursor=${encodeURIComponent(first.body.nextCursor!)}`);
    expect(next.body.posts).toHaveLength(1);
    expect(next.body.nextCursor).toBeNull();
    expect([...(first.body.posts ?? []), ...(next.body.posts ?? [])].map(post => post.id).sort())
      .toEqual(clips.sort());
    access.viewer = owner;
    expect((await read("author=mediapa&limit=1")).body.totalCount).toBe(3);
    setSocialMemoryBlock(owner.profileId, actor("strangerpa").profileId, true);
    access.viewer = actor("strangerpa");
    expect((await read("author=mediapa")).body).toMatchObject({ posts: [], totalCount: 0 });
    access.viewer = owner;
    expect((await read("author=strangerpa")).body).toMatchObject({ posts: [], totalCount: 0 });
  });
});

describe("GET /api/social/posts?lane=discover&tag= : the tag filter", () => {
  it("narrows Across town to one tag, case-insensitively and with or without #", async () => {
    access.viewer = actor("strangerpa");
    for (const raw of ["camden", "CAMDEN", "%23Camden"]) {
      const { status, body } = await read(`lane=discover&tag=${raw}`);
      expect(status).toBe(200);
      const bodies = (body.posts ?? []).map((post) => post.body);
      expect(bodies).toContain("camden pint");
      expect(bodies).not.toContain("soho pint");
      expect(bodies).not.toContain("public one");
    }
  });

  it("refuses a tag that is not one, and a tag on another lane", async () => {
    access.viewer = actor("strangerpa");
    expect((await read("lane=discover&tag=no%20spaces")).status).toBe(400);
    expect((await read("lane=following&tag=camden")).status).toBe(400);
  });
});
