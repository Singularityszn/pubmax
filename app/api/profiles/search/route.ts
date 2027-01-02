// WP7 find-your-lot: search over claimed, non-tombstoned public handles and
// display names.
// Returns ONLY the public projection fields - never email, DOB, userId, or
// tombstone/ownership internals. Rate-limited; errors via publicApiError.

import { isProfileNameQuery } from "@/lib/profileNameSearch.server";
import { readProfileSearch } from "@/lib/profileSearch.server";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
  SOCIAL_ROLLBACK_CODE,
  SOCIAL_ROLLBACK_ERROR,
} from "@/lib/socialLaunch";
import { clientIp, hashIp, isSupabaseConfigured, requiresSupabaseStore } from "@/lib/supabase";

assertServerEnv();

const MIN_PREFIX = 2;

export async function GET(request: Request): Promise<Response> {
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  const access = await requireVerifiedSocialActor(request);
  if (!access.ok) return publicApiError(access.error, access.code, access.status, { retryable: access.retryable === true });
  const limiterKey = `profile-search:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, undefined, undefined, { read: true })) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }

  if (requiresSupabaseStore() && !isSupabaseConfigured()) {
    return publicApiError(
      "Profile search isn't working right now. Try again.",
      "STORE_UNAVAILABLE",
      503,
      { retryable: true },
    );
  }

  const url = new URL(request.url);
  const raw = (url.searchParams.get("q") ?? "").trim().replace(/^@+/, "").replace(/\s+/g, " ").toLowerCase();
  const q = /^[a-z0-9._-]{2,100}$/.test(raw) || isProfileNameQuery(raw) ? raw : "";
  if (!q || q.length < MIN_PREFIX) {
    return publicApiError(
      "Type at least two characters of a name or handle.",
      "INVALID_REQUEST",
      400,
    );
  }

  try {
    return jsonNoStore({ matches: await readProfileSearch(request, q) }, { status: 200 });
  } catch {
    return publicApiError(
      "Profile search isn't working right now. Try again.",
      "STORE_UNAVAILABLE",
      503,
      { retryable: true },
    );
  }
}
