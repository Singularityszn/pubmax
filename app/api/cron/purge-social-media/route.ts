import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { assertCronRequest } from "@/lib/cronAuth";
import { purgeExpiredOutings } from "@/lib/accountOutings.server";
import { isSupabaseConfigured } from "@/lib/supabase";
import { log } from "@/lib/log";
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

function reason(error: unknown): string {
  return String((error as { message?: unknown } | null)?.message ?? error);
}

async function purgeStories(): Promise<number | null> {
  try {
    return await purgeSocialStories();
  } catch (error) {
    log("error", "social_stories.cleanup_failed", { detail: reason(error) });
    return null;
  }
}

export async function GET(request: Request): Promise<Response> {
  const denied = assertCronRequest(request);
  if (denied) return denied;
  const [stories, outings] = await Promise.all([
    purgeStories(),
    isSupabaseConfigured() ? purgeExpiredOutings().then(() => true, () => false) : true,
  ]);
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    try {
      await socialPostVideoStore().sweepExpiredUploads(20);
      if (stories === null || !outings) return cleanupUnavailable();
      return jsonNoStore({ ok: true, stories, skipped: "social_rollback" });
    } catch (error) {
      log("error", "social_media.cleanup_failed", { detail: reason(error) });
      return cleanupUnavailable();
    }
  }
  try {
    const [detached, orphaned, expiredVideoUploads] = await Promise.all([
      purgeDetachedSocialPhotos(50),
      purgeOrphanedSocialPhotoUploads(50),
      socialPostVideoStore().sweepExpiredUploads(20),
    ]);
    if (stories === null || !outings) return cleanupUnavailable();
    return jsonNoStore({ ok: true, stories, detached, orphaned, expiredVideoUploads });
  } catch (error) {
    log("error", "social_media.cleanup_failed", { detail: reason(error) });
    return cleanupUnavailable();
  }
}

function cleanupUnavailable(): Response {
  return publicApiError("Social media cleanup is unavailable.", "UNAVAILABLE", 503, {
    retryable: true,
    compatibilityFields: { ok: false },
  });
}
