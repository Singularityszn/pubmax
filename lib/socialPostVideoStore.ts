import "server-only";

import { randomUUID } from "node:crypto";

import { boundedBody, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { prepareSocialPhoto } from "@/lib/socialPostMedia.server";
import type { SocialPostFields } from "@/lib/socialPosts";
import {
  SOCIAL_VIDEO_MAX_BYTES,
  SOCIAL_VIDEO_SIZE_ERROR,
  socialVideoDerivedKeys,
  socialVideoPlaybackPath,
  type SocialPostVideo,
  type SocialVideoReviewState,
  type SocialVideoType,
  type SocialVideoUploadType,
} from "@/lib/socialPostVideos";
import { SocialPostStoreError } from "@/lib/socialPostWriteRules";
import { InvalidSocialVideo, prepareSocialVideo } from "@/lib/socialVideoPreparation.server";
import { isMissingTableSchema, onMissingDurableWrite, selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin, requiresSupabaseStore, STORAGE_BUCKET } from "@/lib/supabase";
import { uploadUploadedImageObject } from "@/lib/uploadedImage.server";

type VideoActor = { profileId: string };

const UPLOAD_URL_TTL_SECONDS = 2 * 60 * 60;
const PLAYBACK_URL_TTL_SECONDS = 120;

export class SocialPostVideoError extends Error {
  constructor(
    public readonly code: "INVALID_VIDEO" | "TOO_MANY_UPLOADS" | "VIDEO_NOT_FOUND" | "VIDEO_UNAVAILABLE",
    message: string,
  ) {
    super(message);
    this.name = "SocialPostVideoError";
  }
}

type SocialVideoUploadTicket = {
  uploadId: string;
  /** PUT the file here with its own Content-Type. */
  uploadUrl: string;
};

type SocialVideoClip = { sourceBytes: number; byteSize: number; durationSeconds: number };
export type SocialVideoPublication = SocialVideoClip & { uploadId: string };
type StoredSocialVideoClip = SocialVideoClip & { bytes: Uint8Array<ArrayBuffer>; poster: ArrayBuffer };

type HeldSocialVideo = { postId: string; authorProfileId: string; contentType: SocialVideoType; byteSize: number; createdAt: string; hasPoster: boolean };

export type SocialPostVideoStore = {
  createUpload(actor: VideoActor, contentType: SocialVideoUploadType, declaredBytes: number): Promise<SocialVideoUploadTicket>;
  prepareClip(actor: VideoActor, uploadId: string, poster: File): Promise<SocialVideoClip>;
  /** Videos on posts the viewer may already read: approved, or the viewer's own. */
  forPosts(postIds: readonly string[], viewer: VideoActor): Promise<Map<string, SocialPostVideo>>;
  /** Where the bytes of a readable video can be fetched from right now. */
  playback(postId: string, viewer: VideoActor): Promise<{ redirect: string } | { bytes: Uint8Array; contentType: SocialVideoType } | null>;
  poster(postId: string, viewer: VideoActor): Promise<{ redirect: string } | { bytes: ArrayBuffer } | null>;
  heldQueue(limit: number): Promise<HeldSocialVideo[]>;
  review(postId: string, decision: Exclude<SocialVideoReviewState, "held">): Promise<boolean>;
  /** Moderator playback: any state. */
  moderatorPlayback(postId: string): Promise<{ redirect: string } | { bytes: Uint8Array; contentType: SocialVideoType } | null>;
  moderatorPoster(postId: string): Promise<{ redirect: string } | { bytes: ArrayBuffer } | null>;
  /**
   * Remove expired unclaimed uploads and their derived files. The durable
   * sweep also removes claimed sources after their signed upload URLs expire.
   * Return the number of unclaimed intent rows removed.
   */
  sweepExpiredUploads(limit: number): Promise<number>;
};

function dto(postId: string, contentType: SocialVideoType, durationSeconds: number | null, reviewState: SocialVideoReviewState, hasPoster: boolean): SocialPostVideo {
  const url = socialVideoPlaybackPath(postId);
  return { url, contentType, durationSeconds, reviewState, ...(hasPoster ? { posterUrl: `${url}?asset=poster` } : {}) };
}

function missingUpload(): SocialPostVideoError {
  return new SocialPostVideoError("VIDEO_NOT_FOUND", "That video has not finished uploading or has expired.");
}

async function prepareClipBytes(bytes: Uint8Array<ArrayBuffer>, poster: File): Promise<StoredSocialVideoClip> {
  try {
    const [clip, image] = await Promise.all([prepareSocialVideo(new Blob([bytes])), prepareSocialPhoto(poster)]);
    return {
      bytes: new Uint8Array(clip.bytes),
      poster: new Uint8Array(image.bytes).buffer,
      sourceBytes: bytes.byteLength,
      byteSize: clip.bytes.byteLength,
      durationSeconds: clip.durationSeconds,
    };
  } catch (error) {
    if (error instanceof InvalidSocialVideo) throw new SocialPostVideoError("INVALID_VIDEO", error.message);
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Process memory: keyless development. The browser PUTs to our own route.

type MemoryUpload = { id: string; owner: string; contentType: SocialVideoType; declaredBytes: number; bytes: Uint8Array<ArrayBuffer> | null; clip?: StoredSocialVideoClip; claimedPostId: string | null; expiresAt: number };
type MemoryVideo = { postId: string; author: string; uploadId: string; contentType: SocialVideoType; byteSize: number; durationSeconds: number | null; reviewState: SocialVideoReviewState; createdAt: string };

export type MemorySocialPostVideoStore = SocialPostVideoStore & {
  /** The keyless stand-in for the Storage PUT. */
  receiveUpload(actor: VideoActor, uploadId: string, bytes: Uint8Array): Promise<boolean>;
  attach(actor: VideoActor, postId: string, uploadId: string, byteSize: number, durationSeconds: number | null): SocialPostVideo;
};

export function createMemorySocialPostVideoStore(options: { now?: () => Date } = {}): MemorySocialPostVideoStore {
  const uploads = new Map<string, MemoryUpload>();
  const videos = new Map<string, MemoryVideo>();
  const now = options.now ?? (() => new Date());
  const open = (owner: string) => [...uploads.values()].filter((u) => u.owner === owner && !u.claimedPostId && u.expiresAt > now().getTime());
  const play = (video: MemoryVideo | undefined) => {
    const upload = video ? uploads.get(video.uploadId) : null;
    const bytes = upload?.clip?.bytes ?? upload?.bytes;
    return video && bytes ? { bytes, contentType: video.contentType } : null;
  };
  const ownDTO = (video: MemoryVideo) => dto(video.postId, video.contentType, video.durationSeconds, video.reviewState, Boolean(uploads.get(video.uploadId)?.clip));
  const readable = (postId: string, viewer: VideoActor) => {
    const video = videos.get(postId);
    return video && (video.reviewState === "approved" || video.author === viewer.profileId) ? video : undefined;
  };
  return {
    async createUpload(actor, contentType, declaredBytes) {
      if (declaredBytes < 1 || declaredBytes > SOCIAL_VIDEO_MAX_BYTES) throw new SocialPostVideoError("INVALID_VIDEO", "That video is too large.");
      if (open(actor.profileId).length >= 5) throw new SocialPostVideoError("TOO_MANY_UPLOADS", "Finish or drop an earlier video first.");
      const id = randomUUID();
      uploads.set(id, { id, owner: actor.profileId, contentType, declaredBytes, bytes: null, claimedPostId: null, expiresAt: now().getTime() + UPLOAD_URL_TTL_SECONDS * 1000 });
      return { uploadId: id, uploadUrl: `/api/social/videos/uploads/${id}` };
    },
    async receiveUpload(actor, uploadId, bytes) {
      const upload = uploads.get(uploadId);
      if (!upload || upload.owner !== actor.profileId || upload.claimedPostId || upload.expiresAt <= now().getTime()) return false;
      if (upload.bytes || bytes.byteLength < 1 || bytes.byteLength > upload.declaredBytes) return false;
      upload.bytes = new Uint8Array(bytes);
      return true;
    },
    async prepareClip(actor, uploadId, poster) {
      const upload = uploads.get(uploadId);
      if (!upload || upload.owner !== actor.profileId || (!upload.claimedPostId && upload.expiresAt <= now().getTime())) throw missingUpload();
      if (upload.clip) return upload.clip;
      if (!upload.bytes) throw missingUpload();
      const clip = await prepareClipBytes(upload.bytes, poster);
      return upload.clip ??= clip;
    },
    attach(actor, postId, uploadId, byteSize, durationSeconds) {
      const upload = uploads.get(uploadId);
      const already = upload && upload.owner === actor.profileId && upload.claimedPostId === postId ? videos.get(postId) : undefined;
      if (already) return ownDTO(already);
      if (!upload || upload.owner !== actor.profileId || upload.claimedPostId || upload.expiresAt <= now().getTime()) {
        throw new SocialPostVideoError("VIDEO_NOT_FOUND", "That video upload has expired. Choose it again.");
      }
      if (byteSize > upload.declaredBytes) throw new SocialPostVideoError("INVALID_VIDEO", "That video is too large.");
      upload.claimedPostId = postId;
      if (upload.clip) upload.bytes = null;
      const video: MemoryVideo = {
        postId, author: actor.profileId, uploadId, contentType: upload.clip ? "video/mp4" : upload.contentType,
        byteSize: upload.clip?.byteSize ?? byteSize, durationSeconds, reviewState: "approved", createdAt: now().toISOString(),
      };
      videos.set(postId, video);
      return ownDTO(video);
    },
    async forPosts(postIds, viewer) {
      const found = new Map<string, SocialPostVideo>();
      for (const id of postIds) {
        const video = readable(id, viewer);
        if (video) found.set(id, ownDTO(video));
      }
      return found;
    },
    async playback(postId, viewer) {
      return play(readable(postId, viewer));
    },
    async poster(postId, viewer) {
      const video = readable(postId, viewer);
      const bytes = video ? uploads.get(video.uploadId)?.clip?.poster : undefined;
      return bytes ? { bytes } : null;
    },
    async heldQueue(limit) {
      return [...videos.values()]
        .filter((video) => video.reviewState === "held")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
        .slice(0, limit)
        .map((video) => ({ postId: video.postId, authorProfileId: video.author, contentType: video.contentType, byteSize: video.byteSize, createdAt: video.createdAt, hasPoster: Boolean(uploads.get(video.uploadId)?.clip) }));
    },
    async review(postId, decision) {
      const video = videos.get(postId);
      if (!video || video.reviewState !== "held") return false;
      video.reviewState = decision;
      return true;
    },
    async moderatorPlayback(postId) {
      return play(videos.get(postId));
    },
    async moderatorPoster(postId) {
      const video = videos.get(postId);
      const bytes = video ? uploads.get(video.uploadId)?.clip?.poster : undefined;
      return bytes ? { bytes } : null;
    },
    async sweepExpiredUploads(limit) {
      let swept = 0;
      for (const upload of [...uploads.values()]) {
        if (swept >= limit) break;
        if (upload.claimedPostId || upload.expiresAt > now().getTime()) continue;
        uploads.delete(upload.id);
        swept += 1;
      }
      return swept;
    },
  };
}

const memorySocialPostVideoStore = createMemorySocialPostVideoStore();

// ---------------------------------------------------------------------------
// Supabase: 0183 owns upload intents. 0286 binds prepared clips atomically.
// Storage bytes use short signed URLs minted per request.

async function durableOrMemory<T>(operation: () => Promise<T>, fallback: () => Promise<T>, write: boolean): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    if (!isMissingTableSchema(error, ["social_post_videos", "social_video_uploads"])) throw error;
    if (requiresSupabaseStore()) throw error;
    if (!write) return fallback();
    return onMissingDurableWrite({ storeTag: "social-post-videos", migrationHint: "apply migration 0183", fallback });
  }
}

function mapError(error: { message: string }): never {
  if (/too many open Social video uploads/i.test(error.message)) throw new SocialPostVideoError("TOO_MANY_UPLOADS", "Finish or drop an earlier video first.");
  if (/invalid Social video/i.test(error.message)) throw new SocialPostVideoError("INVALID_VIDEO", "That video could not be used.");
  if (/Social video (upload|post) not found/i.test(error.message)) throw new SocialPostVideoError("VIDEO_NOT_FOUND", "That video upload has expired. Choose it again.");
  throw error;
}

async function signedPlayback(objectKey: string): Promise<{ redirect: string } | null> {
  const { data, error } = await requireSupabaseAdmin().storage.from(STORAGE_BUCKET).createSignedUrl(objectKey, PLAYBACK_URL_TTL_SECONDS);
  return error || !data?.signedUrl ? null : { redirect: data.signedUrl };
}

async function readVideoUpload(actor: VideoActor, uploadId: string) {
  const { data, error } = await requireSupabaseAdmin().from("social_video_uploads")
    .select("object_key, declared_bytes, claimed_post_id, expires_at, source_cleanup_due")
    .eq("id", uploadId).eq("owner_profile_id", actor.profileId).maybeSingle();
  if (error) throw error;
  if (!data) throw missingUpload();
  return data;
}

async function readVideoUploadBytes(upload: Awaited<ReturnType<typeof readVideoUpload>>) {
  if (upload.source_cleanup_due || Date.parse(upload.expires_at) <= Date.now()) throw missingUpload();
  const signed = await signedPlayback(upload.object_key);
  if (!signed) throw missingUpload();
  const response = await fetch(signed.redirect, { cache: "no-store" });
  if (response.status === 404) throw missingUpload();
  if (!response.ok) throw new SocialPostVideoError("VIDEO_UNAVAILABLE", "Video upload is unavailable right now.");
  try {
    return await boundedBody(response, Math.min(SOCIAL_VIDEO_MAX_BYTES, Number(upload.declared_bytes)));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) throw new SocialPostVideoError("INVALID_VIDEO", SOCIAL_VIDEO_SIZE_ERROR);
    throw error;
  }
}

export async function prepareSocialStoryClip(actor: VideoActor, uploadId: string) {
  const upload = await readVideoUpload(actor, uploadId);
  if (upload.claimed_post_id) throw missingUpload();
  try {
    return await prepareSocialVideo(new Blob([await readVideoUploadBytes(upload)]));
  } catch (error) {
    if (error instanceof InvalidSocialVideo) throw new SocialPostVideoError("INVALID_VIDEO", error.message);
    throw error;
  }
}

function posterKeyForClip(objectKey: string): string | null {
  return objectKey.endsWith("/clip.mp4") ? objectKey.replace(/clip\.mp4$/, "poster.jpg") : null;
}

async function readVideoRow(postId: string, viewer: VideoActor) {
  const { data, error } = await requireSupabaseAdmin().rpc("read_social_post_videos", {
    p_post_ids: [postId],
    p_viewer_profile_id: viewer.profileId,
  });
  if (error) throw error;
  return data?.[0] ?? null;
}

const supabaseSocialPostVideoStore: SocialPostVideoStore = {
  async createUpload(actor, contentType, declaredBytes) {
    return durableOrMemory(async () => {
      const admin = requireSupabaseAdmin();
      const { data, error } = await admin.rpc("create_social_video_upload", {
        p_owner_profile_id: actor.profileId,
        p_content_type: contentType,
        p_declared_bytes: declaredBytes,
      });
      if (error) mapError(error);
      const row = (data ?? [])[0];
      if (!row) throw new SocialPostVideoError("VIDEO_UNAVAILABLE", "Video upload is unavailable right now.");
      const signed = await admin.storage.from(STORAGE_BUCKET).createSignedUploadUrl(row.object_key);
      if (signed.error || !signed.data?.signedUrl) throw new SocialPostVideoError("VIDEO_UNAVAILABLE", "Video upload is unavailable right now.");
      return { uploadId: row.upload_id, uploadUrl: signed.data.signedUrl };
    }, () => memorySocialPostVideoStore.createUpload(actor, contentType, declaredBytes), true);
  },
  async prepareClip(actor, uploadId, poster) {
    return durableOrMemory(async () => {
      const admin = requireSupabaseAdmin();
      const bucket = admin.storage.from(STORAGE_BUCKET);
      const data = await readVideoUpload(actor, uploadId);
      const keys = socialVideoDerivedKeys(uploadId);
      if (data.claimed_post_id) {
        const { data: video, error: lookupError } = await admin
          .from("social_post_videos").select("byte_size,duration_seconds")
          .eq("post_id", data.claimed_post_id).eq("object_key", keys.clip).maybeSingle();
        if (lookupError) throw lookupError;
        if (!video?.duration_seconds) throw missingUpload();
        return { sourceBytes: Number(data.declared_bytes), byteSize: Number(video.byte_size), durationSeconds: Number(video.duration_seconds) };
      }
      const clip = await prepareClipBytes(await readVideoUploadBytes(data), poster);
      const [videoWrite, photoWrite] = await Promise.all([
        bucket.upload(keys.clip, new Blob([clip.bytes], { type: "video/mp4" }), { contentType: "video/mp4", upsert: false }),
        uploadUploadedImageObject(keys.poster, Buffer.from(clip.poster), "image/jpeg", { upsert: false }),
      ]);
      if ((videoWrite.error && !(await bucket.exists(keys.clip)).data) ||
          (photoWrite && !(await bucket.exists(keys.poster)).data)) {
        throw new SocialPostVideoError("VIDEO_UNAVAILABLE", "Video storage is unavailable right now.");
      }
      return { sourceBytes: clip.sourceBytes, byteSize: clip.byteSize, durationSeconds: clip.durationSeconds };
    }, () => memorySocialPostVideoStore.prepareClip(actor, uploadId, poster), true);
  },
  async forPosts(postIds, viewer) {
    if (postIds.length === 0) return new Map();
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_social_post_videos", {
        p_post_ids: [...postIds],
        p_viewer_profile_id: viewer.profileId,
      });
      if (error) throw error;
      return new Map((data ?? []).map((row) => [
        row.post_id,
        dto(row.post_id, row.content_type as SocialVideoType, row.duration_seconds === null ? null : Number(row.duration_seconds), row.review_state as SocialVideoReviewState, Boolean(posterKeyForClip(row.object_key))),
      ]));
    }, () => memorySocialPostVideoStore.forPosts(postIds, viewer), false);
  },
  async playback(postId, viewer) {
    return durableOrMemory(async () => {
      const row = await readVideoRow(postId, viewer);
      return row ? signedPlayback(row.object_key) : null;
    }, () => memorySocialPostVideoStore.playback(postId, viewer), false);
  },
  async poster(postId, viewer) {
    return durableOrMemory(async () => {
      const row = await readVideoRow(postId, viewer);
      const key = row ? posterKeyForClip(row.object_key) : null;
      return key ? signedPlayback(key) : null;
    }, () => memorySocialPostVideoStore.poster(postId, viewer), false);
  },
  async heldQueue(limit) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("read_held_social_post_videos", {
        p_limit: Math.max(1, Math.min(100, limit)),
      });
      if (error) throw error;
      return (data ?? []).map((row) => ({
        postId: row.post_id,
        authorProfileId: row.author_profile_id,
        contentType: row.content_type as SocialVideoType,
        byteSize: Number(row.byte_size),
        createdAt: row.created_at,
        hasPoster: Boolean(posterKeyForClip(row.object_key)),
      }));
    }, () => memorySocialPostVideoStore.heldQueue(limit), false);
  },
  async review(postId, decision) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().rpc("review_social_post_video", { p_post_id: postId, p_decision: decision });
      if (error) mapError(error);
      return data === true;
    }, () => memorySocialPostVideoStore.review(postId, decision), true);
  },
  async sweepExpiredUploads(limit) {
    return durableOrMemory(async () => {
      const admin = requireSupabaseAdmin();
      // An hour past expiry, so a slow upload that is still being posted is
      // never pulled out from under its composer.
      const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      // Wait for the signed PUT to expire before removing the raw object.
      const sources = await admin.from("social_video_uploads").select("id,object_key")
        .eq("source_cleanup_due", true).not("claimed_post_id", "is", null)
        .lt("expires_at", cutoff).order("expires_at", { ascending: true }).limit(limit);
      if (sources.error) throw sources.error;
      if (sources.data.length) {
        const removal = await admin.storage.from(STORAGE_BUCKET).remove(sources.data.map((row) => row.object_key));
        if (removal.error) throw removal.error;
        const released = await admin.from("social_video_uploads").update({ source_cleanup_due: false })
          .in("id", sources.data.map((row) => row.id));
        if (released.error) throw released.error;
      }
      const { data, error } = await admin
        .from("social_video_uploads")
        .select("id, object_key")
        .is("claimed_post_id", null)
        .lt("expires_at", cutoff)
        .order("expires_at", { ascending: true })
        .limit(limit);
      if (error) throw error;
      const rows = data ?? [];
      if (rows.length === 0) return 0;
      // Bytes first: a row whose object is gone is harmless, an object whose
      // row is gone has nothing left that names it.
      const removed = await admin.storage.from(STORAGE_BUCKET).remove(rows.flatMap((row) => {
        const keys = socialVideoDerivedKeys(row.id);
        return [row.object_key, keys.clip, keys.poster];
      }));
      if (removed.error) throw removed.error;
      const deleted = await admin
        .from("social_video_uploads")
        .delete()
        .in("id", rows.map((row) => row.id))
        .is("claimed_post_id", null);
      if (deleted.error) throw deleted.error;
      return rows.length;
    }, () => memorySocialPostVideoStore.sweepExpiredUploads(limit), false);
  },
  async moderatorPlayback(postId) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin()
        .from("social_post_videos")
        .select("object_key")
        .eq("post_id", postId)
        .maybeSingle();
      if (error) throw error;
      return data ? signedPlayback(data.object_key) : null;
    }, () => memorySocialPostVideoStore.moderatorPlayback(postId), false);
  },
  async moderatorPoster(postId) {
    return durableOrMemory(async () => {
      const { data, error } = await requireSupabaseAdmin().from("social_post_videos")
        .select("object_key").eq("post_id", postId).maybeSingle();
      if (error) throw error;
      const key = data ? posterKeyForClip(data.object_key) : null;
      return key ? signedPlayback(key) : null;
    }, () => memorySocialPostVideoStore.moderatorPoster(postId), false);
  },
};

export function socialPostVideoStore(): SocialPostVideoStore {
  return selectStore(memorySocialPostVideoStore, supabaseSocialPostVideoStore);
}

/** The keyless upload door, or null when Storage takes the PUT directly. */
export function memoryVideoUploadReceiver(): MemorySocialPostVideoStore | null {
  return socialPostVideoStore() === memorySocialPostVideoStore ? memorySocialPostVideoStore : null;
}

export async function createDurableShortVideoPost(
  actor: VideoActor & { handle: string },
  fields: SocialPostFields,
  video: SocialVideoPublication,
  request: { idempotencyKey?: string; requestDigest?: string },
) {
  const { data, error } = await requireSupabaseAdmin().rpc("create_social_short_video_post", {
    p_author_profile_id: actor.profileId,
    p_author_handle: actor.handle,
    p_kind: fields.kind,
    p_visibility: fields.visibility,
    p_body: fields.body,
    p_area_slug: fields.area,
    p_venue_id: fields.venueId,
    p_hashtags: fields.hashtags,
    p_comment_policy: fields.commentPolicy,
    p_name_hidden: fields.nameHidden,
    p_idempotency_key: request.idempotencyKey ?? null,
    p_request_digest: request.requestDigest ?? null,
    p_upload_id: video.uploadId,
    p_source_bytes: video.sourceBytes,
    p_clip_bytes: video.byteSize,
    p_duration_seconds: video.durationSeconds,
  });
  if (error?.message.includes("idempotency conflict")) {
    throw new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That post request key was already used for different content.");
  }
  if (error) mapError(error);
  const row = data?.[0];
  if (!row) throw new SocialPostVideoError("VIDEO_UNAVAILABLE", "Video upload is unavailable right now.");
  return row;
}
