import { assertServerEnv } from "@/lib/serverEnv";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { log } from "@/lib/log";
import type { MatesActivityAnswer } from "@/lib/matesActivity";
import { readMatesActivity } from "@/lib/matesActivity.server";
import { isLimited } from "@/lib/pintDrops";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { hashActor } from "@/lib/supabase";

assertServerEnv();

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "private, no-store" };
const READ_LIMIT = 30;
const READ_WINDOW_MS = 60_000;

/**
 * GET /api/social/mates-activity delegates the activity contract to
 * readMatesActivity. See README.md's Social section for usage and visibility.
 */
export async function GET(request: Request): Promise<Response> {
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) {
    return publicApiError(access.error, access.code, access.status, {
      retryable: access.retryable === true,
      headers: NO_STORE,
    });
  }
  const key = `mates-activity:${hashActor(access.actor.profileId)}`;
  if (await isLimited(key, key, READ_LIMIT, READ_WINDOW_MS, { read: true })) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, {
      retryable: true,
      headers: NO_STORE,
    });
  }
  try {
    const answer: MatesActivityAnswer = { items: await readMatesActivity(access.actor) };
    return jsonNoStore(answer, { headers: NO_STORE });
  } catch (err) {
    log("error", "mates_activity.read_failed", {
      route: "GET /api/social/mates-activity",
      error: err instanceof Error ? err.message : String(err),
    });
    return publicApiError("We couldn't load your friends' pints. Try again.", "MATES_ACTIVITY_UNAVAILABLE", 503, {
      retryable: true,
      headers: NO_STORE,
    });
  }
}
