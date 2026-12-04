import { checkSocialImage, SocialImageScreeningError } from "@/lib/socialPostModeration";
import { assertServerEnv } from "@/lib/serverEnv";
import { publicApiError } from "@/lib/apiError";
import { isLimited } from "@/lib/pintDrops";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import {
  prepareSocialPhoto,
  reconcileSocialPhotoUpload,
  reserveSocialPhotoUpload,
  SOCIAL_PHOTO_MAX_BYTES,
  SocialPhotoError,
  uploadPreparedSocialPhoto,
  type UploadedSocialPhoto,
} from "@/lib/socialPostMedia.server";
import { socialPostStore, SocialPostStoreError, type SocialPostActor } from "@/lib/socialPostStore";
import { socialPostReviewStore, SocialPostReviewError } from "@/lib/socialPostReviewStore";
import { SocialPostVideoError, socialPostVideoStore } from "@/lib/socialPostVideoStore";
import { projectSocialPostPage, projectSocialPostVideo, withApprovedTags } from "@/lib/socialPostProjection.server";
import { parseSocialCreateSubmission } from "@/lib/socialPostSubmission";
import { projectSocialVenueName, resolveSocialVenueId, type SocialVenueResolution } from "@/lib/socialPostVenue.server";
import { enrichSocialPostAuthors, isSocialPostArea, normalizeSocialHashtag, type SocialPostDTO, type SocialPostFields } from "@/lib/socialPosts";
import { normalizeHandle } from "@/lib/profiles";
import { resolveProfileProjection } from "@/lib/profileVisibilityBoundary.server";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";
import { isProfileWithdrawnFromPublic } from "@/lib/accountPublicAccess.server";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";
import {
  londonLanePost,
  SOCIAL_LONDON_LANE,
  SOCIAL_LONDON_LANE_COPY,
  type SocialLondonLanePost,
} from "@/lib/socialLondonLane";
import { socialLondonLaneOpen } from "@/lib/socialLondonLane.server";
import { boundedFormData, boundedJson } from "@/lib/boundedRequest.server";
import { socialPhotoMediaId, socialPostRequestDigest, validSocialPostIdempotencyKey } from "@/lib/socialPostIdempotency.server";
import { readSocialPostCreateRequest } from "@/lib/socialPostCreateRequest.server";

assertServerEnv();

const FEED_RATE_LIMIT = 60;
const FEED_RATE_WINDOW_MS = 60_000;

function privateJson(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("Cache-Control", "private, no-store");
  return Response.json(body, { ...init, headers });
}

async function submissionBody(request: Request): Promise<{
  input: unknown;
  photo: File | null;
  poster: File | null;
  frames: File[];
} | null> {
  try {
    const contentType = request.headers.get("Content-Type") ?? "";
    if (!contentType.toLowerCase().startsWith("multipart/form-data")) {
      return { input: await boundedJson(request), photo: null, poster: null, frames: [] };
    }
    const form = await boundedFormData(request, SOCIAL_PHOTO_MAX_BYTES + 64 * 1024);
    if ([...form.keys()].some((key) => key !== "post" && key !== "photo" && key !== "poster" && key !== "frame")) return null;
    const postParts = form.getAll("post");
    const photoParts = form.getAll("photo");
    const posterParts = form.getAll("poster");
    const frameParts = form.getAll("frame");
    if (frameParts.length > 4 || frameParts.some((frame) => !(frame instanceof File) || frame.size > 600_000)) return null;
    if (postParts.length !== 1 || typeof postParts[0] !== "string" || photoParts.length > 1 || posterParts.length > 1) return null;
    const photo = photoParts[0] ?? null;
    const poster = posterParts[0] ?? null;
    if ((photo !== null && !(photo instanceof File)) || (poster !== null && !(poster instanceof File))) return null;
    return { input: JSON.parse(postParts[0]), photo, poster, frames: frameParts as File[] };
  } catch {
    return null;
  }
}

function videoError(error: SocialPostVideoError): Response {
  const status = error.code === "VIDEO_UNAVAILABLE" ? 503 : error.code === "VIDEO_NOT_FOUND" ? 409 : 400;
  return publicApiError(error.message, error.code, status, { retryable: status === 503, headers: { "Cache-Control": "private, no-store" } });
}

function accessError(access: Exclude<Awaited<ReturnType<typeof requireVerifiedSocialActor>>, { ok: true }>): Response {
  return publicApiError(access.error, access.code, access.status, { retryable: access.retryable === true, headers: { "Cache-Control": "private, no-store" } });
}

function storeError(error: unknown): Response {
  if (error instanceof Error && /invalid Social tags/i.test(error.message)) {
    return publicApiError("Photo tags are not valid.", "INVALID_TAGS", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (error instanceof SocialPostStoreError) {
    const status = error.code === "FORBIDDEN" ? 403
      : error.code === "NOT_FOUND" ? 404
        : error.code === "EDIT_CONFLICT" || error.code === "IDEMPOTENCY_CONFLICT" ? 409
          : error.code === "HIDDEN_NAME_UNAVAILABLE" ? 503
          : 400;
    return publicApiError(error.message, error.code, status, { headers: { "Cache-Control": "private, no-store" } });
  }
  return publicApiError("Social posts are unavailable right now.", "SOCIAL_POSTS_UNAVAILABLE", 503, { retryable: true, headers: { "Cache-Control": "private, no-store" } });
}

/**
 * THE LONDON LANE, READ SIGNED OUT (captain decision 7, 1 Nov 2026; closes D2).
 *
 * It is decided BEFORE identity and reads none: the answer is the same for
 * every caller, a bearer included, so nothing in it can describe the reader.
 * The store owns which posts are in it (`londonLane`); this route adds the
 * active photo tags read for nobody, drops withdrawn authors without adding
 * a face, and copies each post onto the allow-listed stranger's shape.
 *
 * It answers no-store like every Social read: the posts come from a store that
 * changes between two requests, so no shared cache may hold them
 * (`__tests__/sharedCacheHonesty.test.ts`). It is limited per IP, the reader
 * having no account to key on, and it closes with Social: the launch switch
 * and the freeze both pause it (`socialLondonLaneOpen`).
 */
async function londonLaneRead(request: Request, params: URLSearchParams): Promise<Response> {
  if (!socialLondonLaneOpen()) {
    return publicApiError(SOCIAL_LONDON_LANE_COPY.paused, "SOCIAL_LANE_PAUSED", 503, { retryable: true, headers: { "Cache-Control": "private, no-store" } });
  }
  if ([...params.keys()].some((key) => key !== "lane" && key !== "cursor" && key !== "limit")) {
    return publicApiError("Choose a Social feed.", "INVALID_LANE", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return publicApiError("Feed size must be between 1 and 50.", "INVALID_LIMIT", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const limitKey = `social-london-lane:${hashIp(clientIp(request))}`;
  if (await isLimited(limitKey, limitKey, FEED_RATE_LIMIT, FEED_RATE_WINDOW_MS)) {
    return publicApiError("Too many Social feed requests. Slow down.", "RATE_LIMITED", 429, { retryable: true, headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const page = await socialPostStore().londonLane({ cursor: params.get("cursor"), limit });
    const named = await enrichSocialPostAuthors(await withApprovedTags(page.posts, null), { faces: false });
    const posts: SocialLondonLanePost[] = named.map(londonLanePost);
    return privateJson({ posts, nextCursor: page.nextCursor });
  } catch (error) {
    return storeError(error);
  }
}

/**
 * ONE PERSON'S POSTS, for the Posts section on /u/[handle]. The store owns the
 * rule (`authorFeed`): public for anyone verified, friends for a mutual, all of
 * their own for the owner, and a hidden-name post for the owner only. The
 * account's privacy also applies when listing posts by handle.
 */
async function authorRead(
  request: Request,
  actor: SocialPostActor,
  authUserId: string,
  rawAuthor: string,
  params: URLSearchParams,
  limit: number,
): Promise<Response> {
  const handle = normalizeHandle(rawAuthor);
  if (!handle) {
    return publicApiError("Choose a person.", "INVALID_AUTHOR", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const feedKey = `social-post-feed:${hashActor(actor.profileId)}:author`;
  if (await isLimited(feedKey, feedKey, FEED_RATE_LIMIT, FEED_RATE_WINDOW_MS)) {
    return publicApiError("Too many Social feed requests. Slow down.", "RATE_LIMITED", 429, { retryable: true, headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const author = await profileStore().getByHandle(handle);
    if (!author || isProfileTombstoned(author) || await isProfileWithdrawnFromPublic(author)) {
      return publicApiError("We couldn't find that person.", "NOT_FOUND", 404, { headers: { "Cache-Control": "private, no-store" } });
    }
    const profile = await resolveProfileProjection({ request, profile: author, verifyCaller: async () => authUserId });
    if (profile.projection === "limited") {
      return publicApiError("We couldn't find that person.", "NOT_FOUND", 404, { headers: { "Cache-Control": "private, no-store" } });
    }
    const page = await socialPostStore().authorFeed(actor, { profileId: author.id, handle: author.handle }, {
      cursor: params.get("cursor"),
      limit,
    });
    return privateJson({ ...page, posts: await projectSocialPostPage(page.posts, actor) });
  } catch (error) {
    return storeError(error);
  }
}

async function venueMediaRead(actor: SocialPostActor, venue: string, params: URLSearchParams): Promise<Response> {
  if (!venue.trim() || venue.length > 100 || params.size !== 1) {
    return publicApiError("Choose a pub.", "INVALID_VENUE", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const key = `social-post-feed:${hashActor(actor.profileId)}:venue`;
  if (await isLimited(key, key, FEED_RATE_LIMIT, FEED_RATE_WINDOW_MS)) {
    return publicApiError("Too many Social feed requests. Slow down.", "RATE_LIMITED", 429, { headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const posts = await socialPostStore().venueMedia(actor, venue, 12);
    return privateJson({ posts: await projectSocialPostPage(posts, actor) });
  } catch (error) {
    return storeError(error);
  }
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  // The one read a stranger may make. Every other read below needs a verified
  // Social account, exactly as before.
  if (params.get("lane") === SOCIAL_LONDON_LANE) return londonLaneRead(request, params);
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) return accessError(access);
  const venue = params.get("venue");
  if (venue !== null) return venueMediaRead(access.actor, venue, params);
  const author = params.get("author");
  if (author !== null) {
    const rawLimit = params.get("limit");
    const authorLimit = rawLimit === null ? 20 : Number(rawLimit);
    if (!Number.isInteger(authorLimit) || authorLimit < 1 || authorLimit > 50) {
      return publicApiError("Feed size must be between 1 and 50.", "INVALID_LIMIT", 400, { headers: { "Cache-Control": "private, no-store" } });
    }
    return authorRead(request, access.actor, access.authUserId, author, params, authorLimit);
  }
  const lane = params.get("lane") ?? "discover";
  if (lane !== "discover" && lane !== "nearby" && lane !== "following") {
    return publicApiError("Choose a Social feed.", "INVALID_LANE", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const rawLimit = params.get("limit");
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return publicApiError("Feed size must be between 1 and 50.", "INVALID_LIMIT", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const area = params.get("area");
  if (lane === "nearby" && !isSocialPostArea(area)) {
    return publicApiError("Choose a listed area.", "INVALID_AREA", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  // A tag narrows the Across-town lane only, read the way the composer stores it.
  const rawTag = params.get("tag");
  const tag = rawTag === null ? null : normalizeSocialHashtag(rawTag);
  if (rawTag !== null && (lane !== "discover" || !tag)) {
    return publicApiError("Choose a valid tag.", "INVALID_TAG", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const areaScope = lane === "nearby" ? area : "all";
  const feedKey = `social-post-feed:${hashActor(access.actor.profileId)}:${lane}:${areaScope}`;
  if (await isLimited(feedKey, feedKey, FEED_RATE_LIMIT, FEED_RATE_WINDOW_MS)) {
    return publicApiError("Too many Social feed requests. Slow down.", "RATE_LIMITED", 429, { retryable: true, headers: { "Cache-Control": "private, no-store" } });
  }
  try {
    const page = await socialPostStore().feed(access.actor, {
      lane,
      area: area ?? undefined,
      ...(tag ? { tag } : {}),
      cursor: params.get("cursor"),
      limit,
    });
    return privateJson({ ...page, posts: await projectSocialPostPage(page.posts, access.actor) });
  } catch (error) {
    return storeError(error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) return accessError(access);
  const idempotencyKey = request.headers.get("Idempotency-Key");
  if (!validSocialPostIdempotencyKey(idempotencyKey)) return publicApiError("Post request key is not valid.", "INVALID_IDEMPOTENCY_KEY", 400, { headers: { "Cache-Control": "private, no-store" } });
  const submitted = await submissionBody(request);
  if (submitted === null) {
    return publicApiError("Post request is not valid.", "MALFORMED_REQUEST", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const validation = parseSocialCreateSubmission(submitted.input, submitted.photo !== null);
  if (!validation.ok) {
    return publicApiError(validation.error, validation.code, 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  if (Boolean(validation.video) !== Boolean(submitted.poster) || (validation.video ? submitted.frames.length !== 4 : submitted.frames.length !== 0)) {
    return publicApiError("A video needs a cover image.", "INVALID_VIDEO", 400, { headers: { "Cache-Control": "private, no-store" } });
  }
  const limitKey = `social-post-create:${hashActor(access.actor.profileId)}`;
  if (await isLimited(limitKey, limitKey)) {
    return publicApiError("Too many Social posts. Slow down.", "RATE_LIMITED", 429, { retryable: true, headers: { "Cache-Control": "private, no-store" } });
  }
  let fields: SocialPostFields = { ...validation.post, photo: null };
  let resolvedVenue: Extract<SocialVenueResolution, { ok: true }> | null = null;
  if (fields.venueId) {
    const venue = await resolveSocialVenueId(fields.venueId);
    if (!venue.ok) {
      return venue.unavailable
        ? publicApiError("Venue search is unavailable right now.", "VENUE_LOOKUP_UNAVAILABLE", 503, { retryable: true, headers: { "Cache-Control": "private, no-store" } })
        : publicApiError("Choose a pub from Venue search.", "INVALID_VENUE", 400, { headers: { "Cache-Control": "private, no-store" } });
    }
    fields = { ...fields, venueId: venue.venueId };
    resolvedVenue = venue;
  }
  let uploaded: UploadedSocialPhoto | null = null;
  let reserved: UploadedSocialPhoto | null = null;
  let replayExistingMedia = false;
  let requestDigest = socialPostRequestDigest(fields, null, validation.tagHandles, validation.video?.uploadId);
  try {
    const video = validation.video && submitted.poster
      ? { uploadId: validation.video.uploadId, ...await socialPostVideoStore().prepareClip(access.actor, validation.video.uploadId, submitted.poster, submitted.frames) }
      : undefined;
    if (submitted.photo) {
      const prepared = await prepareSocialPhoto(submitted.photo);
      const mediaId = socialPhotoMediaId(access.actor.profileId, idempotencyKey, prepared.sha256);
      fields = {
        ...fields,
        photo: { mediaId, altText: validation.photoAltText! },
      };
      const digest = socialPostRequestDigest(fields, prepared.sha256, validation.tagHandles);
      requestDigest = digest;
      const prior = await readSocialPostCreateRequest(access.actor.profileId, idempotencyKey);
      if (prior && prior.digest !== digest) throw new SocialPostStoreError("IDEMPOTENCY_CONFLICT", "That post request key was already used for different content.");
      replayExistingMedia = prior !== null;
      if (!prior) {
        await checkSocialImage(prepared.bytes);
        reserved = await reserveSocialPhotoUpload(access.actor.profileId, prepared, mediaId, true);
        uploaded = await uploadPreparedSocialPhoto(
          access.actor.profileId,
          prepared,
          undefined,
          reserved.mediaId,
          reserved.objectKey,
          reserved.generation,
        );
      }
    }
    const post = uploaded
      ? await socialPostStore().create(access.actor, fields, {
          media: {
            mediaId: uploaded.mediaId,
            objectKey: uploaded.objectKey,
            sha256: uploaded.sha256,
            width: uploaded.width,
            height: uploaded.height,
            byteSize: uploaded.byteSize,
          },
          tagHandles: validation.tagHandles,
          idempotencyKey,
          requestDigest,
        })
      : await socialPostStore().create(access.actor, fields, {
          idempotencyKey,
          requestDigest,
          tagHandles: validation.tagHandles,
          video,
          ...(replayExistingMedia ? { replayExistingMedia: true } : {}),
        });
    const [tagged] = await withApprovedTags([post], access.actor);
    let projected: SocialPostDTO = await projectSocialVenueName(tagged ?? post, resolvedVenue);
    if (video) projected = await projectSocialPostVideo(projected, access.actor);
    if (validation.reviewRating !== null && fields.venueId) {
      const review = await socialPostReviewStore().attach(access.actor, { id: post.id, venueId: fields.venueId }, validation.reviewRating);
      projected = { ...projected, review };
    }
    return privateJson({ post: projected }, { status: 201 });
  } catch (error) {
    if (reserved) {
      await reconcileSocialPhotoUpload(access.actor.profileId, reserved.mediaId, reserved.generation).catch(() => false);
    }
    if (error instanceof SocialPostVideoError) return videoError(error);
    if (error instanceof SocialPostReviewError) {
      return publicApiError("That score could not be saved. Your post is up without it.", "REVIEW_NOT_SAVED", 409, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (error instanceof SocialImageScreeningError) {
      const unavailable = error.code === "IMAGE_CHECK_UNAVAILABLE";
      return publicApiError(error.message, error.code, unavailable ? 503 : 422, {
        retryable: unavailable, headers: { "Cache-Control": "private, no-store" },
      });
    }
    if (error instanceof SocialPhotoError) {
      const unavailable = error.code === "STORAGE_UNAVAILABLE";
      return publicApiError(error.message, error.code, unavailable ? 503 : 400, {
        retryable: unavailable,
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    return storeError(error);
  }
}
