import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { assertCronRequest } from "@/lib/cronAuth";
import { socialPostVideoStore } from "@/lib/socialPostVideoStore";
import { purgeSocialStories } from "@/lib/socialStoryStore.server";
import {
  purgeDetachedSocialPhotos,
  purgeOrphanedSocialPhotoUploads,
} from "@/lib/socialPostMedia.server";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
} from "@/lib/socialLaunch";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function GET(request: Request): Promise<Response> {
  const denied = assertCronRequest(request);
  if (denied) return denied;
  try {
    const stories = await purgeSocialStories();
    if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
      return jsonNoStore({ ok: true, stories, skipped: "social_rollback" });
    }
    const [detached, orphaned, expiredVideoUploads] = await Promise.all([
      purgeDetachedSocialPhotos(50),
      purgeOrphanedSocialPhotoUploads(50),
      socialPostVideoStore().sweepExpiredUploads(20),
    ]);
    return jsonNoStore({ ok: true, stories, detached, orphaned, expiredVideoUploads });
  } catch {
    return publicApiError("Social media cleanup is unavailable.", "UNAVAILABLE", 503, {
      retryable: true,
      compatibilityFields: { ok: false },
    });
  }
}
