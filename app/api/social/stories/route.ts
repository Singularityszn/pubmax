import { publicApiError } from "@/lib/apiError";
import { boundedFormData, boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { SocialPhotoError } from "@/lib/socialPostMedia.server";
import { SocialImageScreeningError } from "@/lib/socialPostModeration";
import { isSocialPostId } from "@/lib/socialPostPermalink";
import { SocialPostVideoError } from "@/lib/socialPostVideoStore";
import { SOCIAL_STORY_CAPTION_MAX } from "@/lib/socialStories";
import {
  actOnSocialStory, createSocialStory, readSocialStories, readSocialStory, readStoryViewers,
  StoryWriteError, streamSocialStory,
} from "@/lib/socialStoryStore.server";
import { hashActor } from "@/lib/supabase";
import { UPLOAD_FIELDS_ALLOWANCE_BYTES, UPLOAD_PHOTO_MAX_BYTES } from "@/lib/uploadBodyLimit";

export const runtime = "nodejs";
export const maxDuration = 30;

const headers = { "Cache-Control": "private, no-store" };

function missing() {
  return publicApiError("Story not found.", "NOT_FOUND", 404, { headers });
}

function invalid() {
  return publicApiError("Check the story details and try again.", "INVALID_REQUEST", 400, { headers });
}

function rateLimited() {
  return publicApiError("Stories are busy. Try again shortly.", "RATE_LIMITED", 429, { headers, retryable: true });
}

function unavailable() {
  return publicApiError("Stories are unavailable right now.", "UNAVAILABLE", 503, { headers, retryable: true });
}

export async function GET(request: Request): Promise<Response> {
  const query = new URL(request.url).searchParams;
  const asset = query.get("asset");
  const id = query.get("story");
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) return id ? missing() : publicApiError(access.error, access.code, access.status, { headers });
  const key = `social-story-read:${hashActor(access.actor.profileId)}`;
  if (await isLimited(key, key, 240, 60_000)) return rateLimited();
  try {
    if (id === null && asset === null) return Response.json({ stories: await readSocialStories(access.actor) }, { headers });
    if (!isSocialPostId(id)) return missing();
    if (asset === "viewers") {
      const viewers = await readStoryViewers(access.actor, id);
      return viewers ? Response.json({ viewers }, { headers }) : missing();
    }
    if (asset !== "media") return missing();
    const story = await readSocialStory(access.actor, id);
    if (!story || story.state === "rejected") return missing();
    return (await streamSocialStory(request, story)) ?? missing();
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request): Promise<Response> {
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) return publicApiError(access.error, access.code, access.status, { headers });
  const isMultipart = request.headers.get("Content-Type")?.toLowerCase().startsWith("multipart/form-data");
  const actorKey = hashActor(access.actor.profileId);
  if (!isMultipart) {
    let input: Record<string, unknown>;
    try {
      input = requireJsonObject(await boundedJson(request, 2048));
    } catch {
      return invalid();
    }
    const { id, action } = input;
    if (!isSocialPostId(id) || (action !== "seen" && action !== "hide" && action !== "report" && action !== "delete")) return invalid();
    const key = `social-story-${action}:${actorKey}`;
    if (await isLimited(key, key, action === "seen" ? 120 : 12, 60_000)) return rateLimited();
    try {
      return await actOnSocialStory(access.actor, id, action) ? Response.json({ ok: true }, { headers }) : missing();
    } catch {
      return unavailable();
    }
  }

  const key = `social-story-create:${actorKey}`;
  if (await isLimited(key, key, 8, 60_000)) return rateLimited();
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;
  return publish(request, access.actor);
}

async function publish(request: Request, actor: Parameters<typeof createSocialStory>[0]): Promise<Response> {
  try {
    const form = await boundedFormData(request, UPLOAD_PHOTO_MAX_BYTES + UPLOAD_FIELDS_ALLOWANCE_BYTES);
    const id = form.get("id");
    const caption = form.get("caption") ?? "";
    const venueId = form.get("venueId");
    const uploadId = form.get("uploadId");
    const photo = form.get("photo");
    const frames = form.getAll("frame");
    if (frames.some((frame) => !(frame instanceof File) || frame.size > 600_000)) return invalid();
    if (!isSocialPostId(id) || typeof caption !== "string" || caption.length > SOCIAL_STORY_CAPTION_MAX ||
        (venueId !== null && (typeof venueId !== "string" || venueId.length > 120))) return invalid();
    const media = photo instanceof File && uploadId === null ? { photo, uploadId: null, frames: [] as [] }
      : photo === null && isSocialPostId(uploadId) && frames.length === 5 ? { photo: null, uploadId, frames: frames as File[] } : null;
    if (!media || (photo instanceof File && frames.length > 0)) return invalid();
    const story = await createSocialStory(actor, { id, caption: caption.trim(), venueId, ...media });
    return story ? Response.json({ story }, { status: 201, headers }) : missing();
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("That photo is too large.", "PAYLOAD_TOO_LARGE", 413, { headers });
    if (error instanceof StoryWriteError) {
      if (error.code === "NOT_FOUND") return missing();
      return publicApiError(error.message, error.code, error.code === "IDEMPOTENCY_CONFLICT" ? 409 : 400, { headers });
    }
    if (error instanceof SocialImageScreeningError) {
      const unavailable = error.code === "IMAGE_CHECK_UNAVAILABLE";
      return publicApiError(error.message, error.code, unavailable ? 503 : 422, { retryable: unavailable, headers });
    }
    if (error instanceof SocialPhotoError && error.code !== "STORAGE_UNAVAILABLE") {
      return publicApiError(error.message, error.code, 400, { headers });
    }
    if (error instanceof SocialPostVideoError && error.code !== "VIDEO_UNAVAILABLE") {
      return publicApiError(error.message, error.code, 400, { headers });
    }
    return unavailable();
  }
}
