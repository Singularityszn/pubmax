import { publicApiError } from "@/lib/apiError";
import { isLimited } from "@/lib/pintDrops";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { socialPostExtraPhotoStore } from "@/lib/socialPostExtraPhotoStore";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";
import { SIGNED_OUT_MEDIA_READER, socialPostStore } from "@/lib/socialPostStore";
import { socialLondonLaneOpen } from "@/lib/socialLondonLane.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ mediaId: string }> };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function missing(): Response {
  return publicApiError("Photo not found.", "NOT_FOUND", 404, { headers: { "Cache-Control": "private, no-store" } });
}

/**
 * GET /api/social/photos/:mediaId: photo 2, 3 or 4 of a post, checked against
 * the reader on every request and served same-origin, as the first photo is
 * through /api/social/media.
 */
export async function GET(request: Request, context: Context): Promise<Response> {
  const access = await requireVerifiedSocialActor(request);
  return serve(request, access, context);
}

async function serve(
  request: Request,
  access: Awaited<ReturnType<typeof requireVerifiedSocialActor>>,
  context: Context,
): Promise<Response> {
  const { mediaId } = await context.params;
  if (!UUID.test(mediaId)) return missing();
  const viewer = access.ok ? access.actor : SIGNED_OUT_MEDIA_READER;
  if (!access.ok && !socialLondonLaneOpen()) return missing();
  const key = access.ok ? `social-extra-photo-read:${hashActor(access.actor.profileId)}` : `social-london-media:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, 240, 60_000)) return missing();
  try {
    if (!access.ok) {
      const postId = await socialPostExtraPhotoStore().approvedPostId(mediaId);
      if (!postId || !(await socialPostStore().londonLaneHasPost(postId))) return missing();
    }
    const image = await socialPostExtraPhotoStore().read(viewer, mediaId);
    if (!image) return missing();
    return new Response(new Uint8Array(image.bytes), {
      status: 200,
      headers: {
        "Content-Type": image.contentType,
        "Content-Length": String(image.bytes.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch {
    return missing();
  }
}
