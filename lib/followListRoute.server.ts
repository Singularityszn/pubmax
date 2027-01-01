import "server-only";

import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { followListEntries, handleToReadFor } from "@/lib/followListProjection.server";
import { followStore } from "@/lib/followStore";
import { normalizeHandle } from "@/lib/profiles";
import { assertServerEnv } from "@/lib/serverEnv";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { isSocialFriendsLaunchEnabled, SOCIAL_FRIENDS_LAUNCH_ENV, SOCIAL_ROLLBACK_CODE, SOCIAL_ROLLBACK_ERROR } from "@/lib/socialLaunch";

assertServerEnv();

const failures = {
  followers: "We couldn't load who follows this handle. Try again.",
  following: "We couldn't load who this handle follows. Try again.",
  lot: "We couldn't load this group. Try again.",
};

export function followListRoute(relation: keyof typeof failures) {
  return async (request: Request, { params }: { params: Promise<{ handle: string }> }) => {
    if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
      return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
    }
    const access = await requireVerifiedSocialActor(request);
    if (!access.ok) {
      return publicApiError(access.error, access.code, access.status, {
        retryable: access.retryable === true,
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const handle = normalizeHandle((await params).handle);
    if (!handle) return jsonNoStore({ [relation]: [] });

    try {
      const store = followStore();
      const target = await handleToReadFor(access.actor, handle);
      if (relation === "lot") {
        const mutuals = await store.listMutuals(target);
        const hidden = await withdrawnHandles(mutuals);
        return jsonNoStore({ lot: mutuals.filter((entry) => !hidden.has(normalizeHandle(entry))) });
      }
      const handles = await (relation === "followers" ? store.listFollowers(target) : store.listFollowing(target));
      return jsonNoStore({ [relation]: await followListEntries(handles) });
    } catch {
      return publicApiError(failures[relation], "STORE_UNAVAILABLE", 503, { retryable: true });
    }
  };
}
