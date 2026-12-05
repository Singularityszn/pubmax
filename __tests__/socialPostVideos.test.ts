import { readFileSync } from "node:fs";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createDurableShortVideoPost, createMemorySocialPostVideoStore, prepareSocialStoryClip, socialPostVideoStore } from "@/lib/socialPostVideoStore";
import {
  formatSocialVideoDuration,
  parseSocialVideoDuration,
} from "@/lib/socialPostVideos";
import { parseSocialCreateSubmission } from "@/lib/socialPostSubmission";
import { rangedVideoResponse } from "@/lib/socialVideoRange";
import { prepareSocialVideo } from "@/lib/socialVideoPreparation.server";
import * as videoPreparation from "@/lib/socialVideoPreparation.server";
import { validateSocialPostCreate } from "@/lib/socialPosts";

const durable = vi.hoisted(() => ({ admin: null as SupabaseClient | null }));
vi.mock("@/lib/supabase", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/supabase")>(),
  isSupabaseConfigured: () => durable.admin !== null,
  requireSupabaseAdmin: () => {
    if (!durable.admin) throw new Error("Missing test client");
    return durable.admin;
  },
}));

afterEach(() => {
  durable.admin = null;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const UPLOAD = "33333333-3333-4333-8333-333333333333";
const fixture = (name: string) => readFileSync(new URL(`./fixtures/social-video/${name}`, import.meta.url));
const mp4 = fixture("tagged.mp4");
const poster = new File([fixture("poster.jpg")], "poster.jpg", { type: "image/jpeg" });

describe("Social video rules", () => {
  it("removes location metadata from an AVC clip and rejects a long or forged clip", async () => {
    const location = Buffer.from("loci");
    expect(mp4.includes(location)).toBe(true);
    const clip = await prepareSocialVideo(new Blob([mp4]));
    expect(clip.durationSeconds).toBeCloseTo(1, 1);
    expect(Buffer.from(clip.bytes).includes(location)).toBe(false);
    await expect(prepareSocialVideo(new Blob([fixture("long.mp4")]))).rejects.toThrow("60 seconds");
    await expect(prepareSocialVideo(new Blob([mp4.subarray(0, 32)]))).rejects.toThrow("H.264");
  });

  it("caps clips at one minute and prints the duration as m:ss", () => {
    expect(parseSocialVideoDuration(42.567)).toBe(42.57);
    expect(parseSocialVideoDuration(60)).toBe(60);
    expect([0, -1, 60.001, Number.NaN, "42"].map(parseSocialVideoDuration)).toEqual([null, null, null, null, null]);
    expect(formatSocialVideoDuration(6)).toBe("0:06");
    expect(formatSocialVideoDuration(185)).toBe("3:05");
  });

  it("takes one video per post, with an optional caption and no photo", () => {
    const base = { kind: "standard", visibility: "friends", body: "Reel night", commentPolicy: "open" };
    const parsed = parseSocialCreateSubmission({ ...base, videoUploadId: UPLOAD, videoDurationSeconds: 12 }, false);
    expect(parsed.ok && parsed.video).toEqual({ uploadId: UPLOAD, durationSeconds: 12 });
    expect(parseSocialCreateSubmission({ ...base, videoUploadId: UPLOAD, photoAltText: "x" }, true)).toMatchObject({ ok: false, code: "INVALID_VIDEO" });
    expect(parseSocialCreateSubmission({ ...base, body: "", videoUploadId: UPLOAD }, false)).toMatchObject({ ok: true, post: { body: "" } });
    expect(parseSocialCreateSubmission({ ...base, videoUploadId: "not-a-uuid" }, false)).toMatchObject({ ok: false, code: "INVALID_VIDEO" });
    expect(parseSocialCreateSubmission({ ...base, videoDurationSeconds: 12 }, false)).toMatchObject({ ok: false });
    expect(parseSocialCreateSubmission({ ...base, videoUploadId: UPLOAD, videoDurationSeconds: 61 }, false)).toMatchObject({ ok: false, code: "INVALID_VIDEO" });
    expect(parseSocialCreateSubmission({ ...base, videoUploadId: UPLOAD, videoDurationSeconds: "12" }, false)).toMatchObject({ ok: false, code: "INVALID_VIDEO" });
    // The server measures the stored video even when the client sends no length.
    expect(parseSocialCreateSubmission({ ...base, videoUploadId: UPLOAD }, false)).toMatchObject({ ok: true });
  });
});

describe("memory Social video store", () => {
  it("prepares a video without screening its poster or frames", async () => {
    const store = createMemorySocialPostVideoStore();
    const actor = { profileId: "alice" };
    const ticket = await store.createUpload(actor, "video/mp4", mp4.byteLength);
    await store.receiveUpload(actor, ticket.uploadId, mp4);
    await store.prepareClip(actor, ticket.uploadId, poster);
  });

  it("receives only the owner's bytes, binds once, and makes the video immediately readable", async () => {
    const store = createMemorySocialPostVideoStore();
    const alice = { profileId: "alice" };
    const bob = { profileId: "bob" };
    const ticket = await store.createUpload(alice, "video/mp4", mp4.byteLength);
    expect(ticket.uploadUrl).toBe(`/api/social/videos/uploads/${ticket.uploadId}`);
    expect(await store.receiveUpload(bob, ticket.uploadId, mp4)).toBe(false);
    await expect(store.prepareClip(alice, ticket.uploadId, poster)).rejects.toThrow(/not finished/);
    expect(await store.receiveUpload(alice, ticket.uploadId, new Uint8Array(mp4.byteLength + 1))).toBe(false);
    expect(await store.receiveUpload(alice, ticket.uploadId, mp4)).toBe(true);
    expect(await store.receiveUpload(alice, ticket.uploadId, mp4)).toBe(false);
    await expect(store.prepareClip(bob, ticket.uploadId, poster)).rejects.toThrow(/not finished/);
    const clip = await store.prepareClip(alice, ticket.uploadId, poster);
    expect(clip.sourceBytes).toBe(mp4.byteLength);

    const video = await store.attach(alice, "post-1", ticket.uploadId, clip.sourceBytes, clip.durationSeconds);
    expect(video).toMatchObject({ url: "/api/social/videos/post-1", posterUrl: "/api/social/videos/post-1?asset=poster", reviewState: "approved", durationSeconds: clip.durationSeconds });
    expect(() => store.attach(alice, "post-2", ticket.uploadId, 10, null)).toThrow(/expired/);
    // A retried post that lost its answer gets the same video back (Codex review on #2186).
    expect(await store.attach(alice, "post-1", ticket.uploadId, mp4.byteLength, 12)).toMatchObject({ url: "/api/social/videos/post-1" });
    expect((await store.prepareClip(alice, ticket.uploadId, poster)).byteSize).toBe(clip.byteSize);

    expect((await store.forPosts(["post-1"], bob)).get("post-1")?.reviewState).toBe("approved");
    expect(await store.playback("post-1", bob)).toMatchObject({ contentType: "video/mp4" });
    expect(await store.poster("post-1", bob)).not.toBeNull();
  });

  it("sweeps uploads that expired without a post, and keeps the ones that were posted", async () => {
    let clock = Date.parse("2026-10-17T12:00:00Z");
    const store = createMemorySocialPostVideoStore({ now: () => new Date(clock) });
    const dave = { profileId: "dave" };
    const abandoned = await store.createUpload(dave, "video/mp4", mp4.byteLength);
    const posted = await store.createUpload(dave, "video/mp4", mp4.byteLength);
    await store.receiveUpload(dave, posted.uploadId, mp4);
    await store.prepareClip(dave, posted.uploadId, poster);
    await store.attach(dave, "post-d", posted.uploadId, mp4.byteLength, null);
    expect(await store.sweepExpiredUploads(10)).toBe(0);
    clock += 3 * 60 * 60 * 1000;
    expect(await store.sweepExpiredUploads(10)).toBe(1);
    expect(await store.receiveUpload(dave, abandoned.uploadId, mp4)).toBe(false);
    expect(await store.playback("post-d", dave)).toMatchObject({ contentType: "video/mp4" });
  });

  it("caps open intents at five per person", async () => {
    const store = createMemorySocialPostVideoStore();
    for (let i = 0; i < 5; i += 1) await store.createUpload({ profileId: "carol" }, "video/mp4", 10);
    await expect(store.createUpload({ profileId: "carol" }, "video/mp4", 10)).rejects.toThrow(/earlier video/);
  });
});

describe("ranged video answers", () => {
  const bytes = new Uint8Array(Array.from({ length: 100 }, (_, i) => i));

  it("answers a whole file, an open range, a closed range and a suffix", async () => {
    const whole = rangedVideoResponse(bytes, "video/mp4", null);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    const open = rangedVideoResponse(bytes, "video/mp4", "bytes=90-");
    expect(open.status).toBe(206);
    expect(open.headers.get("content-range")).toBe("bytes 90-99/100");
    const closed = rangedVideoResponse(bytes, "video/mp4", "bytes=10-19");
    expect([...new Uint8Array(await closed.arrayBuffer())]).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
    const suffix = rangedVideoResponse(bytes, "video/mp4", "bytes=-5");
    expect(suffix.headers.get("content-range")).toBe("bytes 95-99/100");
  });

  it("refuses a range past the end", () => {
    const refused = rangedVideoResponse(bytes, "video/mp4", "bytes=200-300");
    expect(refused.status).toBe(416);
    expect(refused.headers.get("content-range")).toBe("bytes */100");
  });
});


describe("durable Social video boundaries", () => {
  it("preserves both published objects when another preparation finishes later", async () => {
    let release!: () => void;
    const delayed = new Promise<void>((resolve) => { release = resolve; });
    let started!: () => void;
    const secondStarted = new Promise<void>((resolve) => { started = resolve; });
    let calls = 0;
    vi.spyOn(videoPreparation, "prepareSocialVideo").mockImplementation(async () => {
      calls += 1;
      if (calls === 2) { started(); await delayed; }
      return { bytes: new Uint8Array([calls]).buffer, durationSeconds: 1 };
    });
    const stored = new Map<string, Uint8Array>();
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.includes("/rest/v1/social_video_uploads")) return Response.json({
        object_key: "source.mp4", declared_bytes: mp4.byteLength,
        claimed_post_id: null, source_cleanup_due: false, expires_at: "2099-01-01T00:00:00Z",
      });
      if (init?.method === "POST" && url.includes("/object/sign/")) return Response.json({ signedURL: "/object/sign/source.mp4?token=test" });
      if (init?.method === "POST" && url.includes("/storage/v1/object/")) {
        const body = (init.body as FormData).get("") as Blob;
        const bytes = new Uint8Array(await body.arrayBuffer());
        const headers = new Headers(init.headers);
        if (stored.has(url) && headers.get("x-upsert") !== "true") return Response.json({ message: "Duplicate" }, { status: 409 });
        stored.set(url, bytes);
        return Response.json({ Key: "stored" });
      }
      return new Response(mp4);
    });
    vi.stubGlobal("fetch", transport);
    durable.admin = createClient("https://storage.test", "test-service-key", {
      global: { fetch: transport }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const store = socialPostVideoStore();
    const first = store.prepareClip({ profileId: "alice" }, UPLOAD, poster);
    await first;
    const second = store.prepareClip({ profileId: "alice" }, UPLOAD, poster);
    await secondStarted;
    const published = new Map(stored);
    release();
    await expect(second).resolves.toBeDefined();
    for (const [key, value] of published) expect(stored.get(key)).toEqual(value);
    expect(stored.size).toBe(4);
  });

  it.each(["partial upload", "failed post creation"])("retries after %s without reusing objects", async (failure) => {
    vi.spyOn(videoPreparation, "prepareSocialVideo").mockResolvedValue({ bytes: new Uint8Array([1, 2, 3]).buffer, durationSeconds: 1 });
    const stored = new Set<string>();
    let failPoster = failure === "partial upload";
    let creationAttempts = 0;
    let publishedKey: string | null = null;
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.includes("/rest/v1/rpc/create_social_short_video_post")) {
        creationAttempts += 1;
        if (creationAttempts === 1) return Response.json({ message: "Creation unavailable" }, { status: 500 });
        const args = JSON.parse(String(init?.body));
        publishedKey = args.p_clip_object_key;
        if (![...stored].some((key) => key.endsWith(`/${publishedKey}`))) return Response.json({ message: "Missing clip" }, { status: 400 });
        return Response.json([{ id: "published-post", clip_object_key: publishedKey }]);
      }
      if (url.includes("/rest/v1/social_video_uploads")) return Response.json({
        object_key: "source.mp4", declared_bytes: mp4.byteLength,
        claimed_post_id: null, source_cleanup_due: false, expires_at: "2099-01-01T00:00:00Z",
      });
      if (init?.method === "POST" && url.includes("/object/sign/")) return Response.json({ signedURL: "/object/sign/source.mp4?token=test" });
      if (init?.method === "POST" && url.includes("/storage/v1/object/")) {
        if (failPoster && url.endsWith("poster.jpg")) {
          failPoster = false;
          return Response.json({ message: "Unavailable" }, { status: 500 });
        }
        if (stored.has(url)) return Response.json({ message: "Duplicate" }, { status: 409 });
        stored.add(url);
        return Response.json({ Key: "stored" });
      }
      return new Response(mp4);
    });
    vi.stubGlobal("fetch", transport);
    durable.admin = createClient("https://storage.test", "test-service-key", {
      global: { fetch: transport }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const store = socialPostVideoStore();
    const validation = validateSocialPostCreate({ kind: "standard", visibility: "public", body: "A video", hashtags: [], commentPolicy: "open" });
    if (!validation.ok) throw new Error(validation.error);
    const actor = { profileId: "alice", handle: "alice" };
    if (failure === "partial upload") {
      await expect(store.prepareClip({ profileId: "alice" }, UPLOAD, poster)).rejects.toThrow("Video storage is unavailable");
    } else {
      const first = await store.prepareClip(actor, UPLOAD, poster);
      await expect(createDurableShortVideoPost(actor, validation.value, { uploadId: UPLOAD, ...first }, {})).rejects.toThrow();
    }
    const earlier = new Set(stored);
    const retry = await store.prepareClip({ profileId: "alice" }, UPLOAD, poster);
    expect(retry.objectKey).toBeTruthy();
    expect([...stored].filter((key) => !earlier.has(key))).toHaveLength(2);
    if (failure === "failed post creation") {
      const post = await createDurableShortVideoPost(actor, validation.value, { uploadId: UPLOAD, ...retry }, {});
      expect(post).toMatchObject({ id: "published-post", clip_object_key: retry.objectKey });
      expect(publishedKey).toBe(retry.objectKey);
    }
  });

  it("refuses a video post with a retryable error before migration 0303 is applied", async () => {
    const transport = vi.fn<typeof fetch>(async (input) => String(input).includes("/rest/v1/rpc/create_social_short_video_post")
      ? Response.json({ code: "PGRST202", message: "Could not find the function public.create_social_short_video_post in the schema cache" }, { status: 404 })
      : Response.json({ message: "Unexpected request" }, { status: 500 }));
    durable.admin = createClient("https://storage.test", "test-service-key", {
      global: { fetch: transport }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const validation = validateSocialPostCreate({ kind: "standard", visibility: "public", body: "A video", hashtags: [], commentPolicy: "open" });
    if (!validation.ok) throw new Error(validation.error);
    const clip = { uploadId: UPLOAD, sourceBytes: 100, byteSize: 98, durationSeconds: 1, objectKey: `social-video/alice/videos/${UPLOAD}/generation/clip.mp4` };

    await expect(createDurableShortVideoPost({ profileId: "alice", handle: "alice" }, validation.value, clip, {}))
      .rejects.toMatchObject({ code: "VIDEO_UNAVAILABLE" });
  });

  it("removes expired abandoned generations while preserving the published pair", async () => {
    const prefix = `social-video/alice/videos/${UPLOAD}`;
    const published = `${prefix}/published/clip.mp4`;
    let removed: string[] = [];
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.includes("/rest/v1/social_post_videos")) return Response.json([{ object_key: published }]);
      if (url.includes("/rest/v1/social_video_uploads")) {
        if (init?.method === "PATCH") return new Response(null, { status: 204 });
        if (url.includes("source_cleanup_due")) return Response.json([{ id: UPLOAD, object_key: "source.mp4", owner_profile_id: "alice" }]);
        return Response.json([]);
      }
      if (url.includes("/object/list/")) {
        const body = JSON.parse(String(init?.body));
        return Response.json(body.prefix === prefix ? [{ name: "published", id: null }, { name: "abandoned", id: null }] : []);
      }
      if (init?.method === "DELETE" && url.includes("/storage/v1/object/")) {
        removed = JSON.parse(String(init.body)).prefixes;
        return Response.json([]);
      }
      return new Response(null, { status: 500 });
    });
    vi.stubGlobal("fetch", transport);
    durable.admin = createClient("https://storage.test", "test-service-key", {
      global: { fetch: transport }, auth: { persistSession: false, autoRefreshToken: false },
    });
    await socialPostVideoStore().sweepExpiredUploads(10);
    expect(removed).toEqual(expect.arrayContaining(["source.mp4", `${prefix}/abandoned/clip.mp4`, `${prefix}/abandoned/poster.jpg`]));
    expect(removed).not.toContain(published);
    expect(removed).not.toContain(`${prefix}/published/poster.jpg`);
  });

  it.each(["claimed", "unclaimed"])("batches expired %s video generations", async (kind) => {
    const prefix = `social-video/alice/videos/${UPLOAD}`;
    const batches: string[][] = [];
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.includes("/rest/v1/social_post_videos")) return Response.json([]);
      if (url.includes("/rest/v1/social_video_uploads")) {
        if (init?.method === "PATCH" || init?.method === "DELETE") return new Response(null, { status: 204 });
        const claimed = url.includes("source_cleanup_due");
        return Response.json((kind === "claimed") === claimed ? [{ id: UPLOAD, object_key: "source.mp4", owner_profile_id: "alice" }] : []);
      }
      if (url.includes("/object/list/")) {
        const body = JSON.parse(String(init?.body));
        return Response.json(body.prefix === prefix ? Array.from({ length: 501 }, (_, i) => ({ name: `generation-${i}`, id: null })) : []);
      }
      if (init?.method === "DELETE" && url.includes("/storage/v1/object/")) {
        const keys = JSON.parse(String(init.body)).prefixes as string[];
        batches.push(keys);
        return keys.length > 1000 ? new Response("too many", { status: 400 }) : Response.json([]);
      }
      return new Response(null, { status: 500 });
    });
    vi.stubGlobal("fetch", transport);
    durable.admin = createClient("https://storage.test", "test-service-key", { global: { fetch: transport }, auth: { persistSession: false, autoRefreshToken: false } });
    await socialPostVideoStore().sweepExpiredUploads(10);
    expect(batches.length).toBeGreaterThan(1);
    expect(batches.every((batch) => batch.length <= 1000)).toBe(true);
    expect(batches.flat()).toContain(`${prefix}/generation-500/clip.mp4`);
  });

  it("prepares story video without screening frames", async () => {
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.includes("/rest/v1/social_video_uploads")) {
        return Response.json({ object_key: "source.mp4", declared_bytes: mp4.byteLength,
          claimed_post_id: null, source_cleanup_due: false, expires_at: "2099-01-01T00:00:00Z" });
      }
      if (init?.method === "POST" && url.includes("/object/sign/")) return Response.json({ signedURL: "/object/sign/source.mp4?token=test" });
      return new Response(mp4);
    });
    vi.stubGlobal("fetch", transport);
    durable.admin = createClient("https://storage.test", "test-service-key", {
      global: { fetch: transport }, auth: { persistSession: false, autoRefreshToken: false },
    });
    expect((await prepareSocialStoryClip({ profileId: "alice" }, UPLOAD)).durationSeconds).toBeCloseTo(1, 1);
  });

  it("sends validated binary bytes through the real storage client's multipart upload", async () => {
    const validatedBytes = new Uint8Array([0, 255, 128, 254, 1]);
    vi.spyOn(videoPreparation, "prepareSocialVideo").mockResolvedValueOnce({
      bytes: validatedBytes.buffer, durationSeconds: 1,
    });
    const stored = new Map<string, { bytes: Uint8Array; contentType: string }>();
    const transport = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url.includes("/rest/v1/social_video_uploads")) {
        if (init?.method === "PATCH") return Response.json({ id: UPLOAD });
        return Response.json({ object_key: "source.mp4", declared_bytes: mp4.byteLength,
          claimed_post_id: null, expires_at: "2099-01-01T00:00:00Z" });
      }
      if (init?.method === "POST" && url.includes("/object/sign/")) return Response.json({ signedURL: "/object/sign/source.mp4?token=test" });
      if (init?.method === "POST" && url.includes("/storage/v1/object/")) {
        expect(init.body).toBeInstanceOf(FormData);
        const form = init.body as FormData;
        const body = form.get("");
        expect(body).toBeInstanceOf(Blob);
        const file = body as Blob;
        stored.set(url.endsWith("clip.mp4") ? "clip" : "poster", {
          bytes: new Uint8Array(await file.arrayBuffer()), contentType: file.type,
        });
        return Response.json({ Key: "stored" });
      }
      return new Response(mp4);
    });
    vi.stubGlobal("fetch", transport);
    durable.admin = createClient("https://storage.test", "test-service-key", {
      global: { fetch: transport }, auth: { persistSession: false, autoRefreshToken: false },
    });
    const clip = await socialPostVideoStore().prepareClip({ profileId: "alice" }, UPLOAD, poster);
    expect(clip.byteSize).toBe(5);
    expect(stored.get("clip")).toEqual({ bytes: validatedBytes, contentType: "video/mp4" });
    expect(stored.get("poster")?.contentType).toBe("image/jpeg");
    expect([...stored.get("poster")!.bytes.subarray(0, 3)]).toEqual([255, 216, 255]);
  });
});
