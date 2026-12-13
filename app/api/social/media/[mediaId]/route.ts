import { publicApiError } from "@/lib/apiError";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { downloadUploadedImageObject } from "@/lib/uploadedImage.server";
import { socialPostConsentStore } from "@/lib/socialPostConsentStore";
import { isLimited } from "@/lib/pintDrops";
import { hashActor } from "@/lib/supabase";

type Context = { params: Promise<{ mediaId: string }> };
type VerifiedAccess = Extract<Awaited<ReturnType<typeof requireVerifiedSocialActor>>, { ok: true }>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function missing(): Response {
  return publicApiError("Photo not found.", "NOT_FOUND", 404, { headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(request: Request, context: Context): Promise<Response> {
  const access = await requireVerifiedSocialActor(request);
  return access.ok ? serve(access, context) : missing();
}

async function serve(access: VerifiedAccess, context: Context): Promise<Response> {
  const limitKey = `social-media-sign:${hashActor(access.actor.profileId)}`;
  if (await isLimited(limitKey, limitKey, 120, 60_000, { read: true })) return missing();
  const { mediaId } = await context.params;
  if (!UUID.test(mediaId)) return missing();
  try {
    return await deliver(await socialPostConsentStore.mediaObjectKey(access.actor, mediaId));
  } catch { return missing(); }
}

async function deliver(objectKey: string | null): Promise<Response> {
  if (!objectKey) return missing();
  // A copied Storage grant would bypass later audience or consent changes.
  // Keep delivery behind the current permission check on every request.
  const image = await downloadUploadedImageObject(objectKey);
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
}
