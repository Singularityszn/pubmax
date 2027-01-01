import { publicApiError } from "@/lib/apiError";
import { boundedBody, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { isLimited } from "@/lib/pintDrops";
import { hashActor } from "@/lib/supabase";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { memoryVideoUploadReceiver } from "@/lib/socialPostVideoStore";
import { SOCIAL_VIDEO_MAX_BYTES, SOCIAL_VIDEO_SIZE_ERROR } from "@/lib/socialPostVideos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * PUT /api/social/videos/uploads/:id: the KEYLESS stand-in for the Storage
 * upload URL, so `npm run dev` can post a video with no Supabase. With Storage
 * configured the intent hands out a Storage URL instead and this door answers
 * 404 for every id.
 */
export async function PUT(request: Request, context: RouteContext<"/api/social/videos/uploads/[uploadId]">): Promise<Response> {
  const receiver = memoryVideoUploadReceiver();
  if (!receiver) return publicApiError("Upload not found.", "NOT_FOUND", 404, { headers: NO_STORE });
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) return publicApiError(access.error, access.code, access.status, { headers: NO_STORE });
  const key = `social-video-receive:${hashActor(access.actor.profileId)}`;
  if (await isLimited(key, key, 10, 60 * 60_000)) {
    return publicApiError("Too many videos for now. Try again later.", "RATE_LIMITED", 429, { retryable: true, headers: NO_STORE });
  }
  const { uploadId } = await context.params;
  if (!UUID.test(uploadId)) return publicApiError("Upload not found.", "NOT_FOUND", 404, { headers: NO_STORE });
  let bytes: Uint8Array<ArrayBuffer>;
  try {
    bytes = await boundedBody(request, SOCIAL_VIDEO_MAX_BYTES);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError(SOCIAL_VIDEO_SIZE_ERROR, "VIDEO_TOO_LARGE", 413, { headers: NO_STORE });
    return publicApiError("We couldn't read that video. Choose another.", "INVALID_VIDEO", 400, { headers: NO_STORE });
  }
  const stored = await receiver.receiveUpload(access.actor, uploadId, bytes);
  return stored
    ? new Response(null, { status: 204, headers: NO_STORE })
    : publicApiError("Upload not found.", "NOT_FOUND", 404, { headers: NO_STORE });
}
