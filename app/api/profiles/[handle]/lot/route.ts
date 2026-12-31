// The handles in a MUTUAL follow with this profile — its "lot" (the Social Loop
// definition of a friend: each side follows the other). Read by the Social
// people directory (components/social/PeopleDirectory.tsx), a crew's page
// (app/social/crews/[crewId]) and a profile's people list
// (app/u/[handle]/people/[relation]). /feed is a permanent redirect to /social.
//
// A one-way follow is NOT a friend here, which is why this is distinct from
// /following. Same seam as the sibling routes (Supabase when configured, memory
// otherwise). A read that failed is a retryable 503, never an empty lot.

import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { withdrawnHandles } from "@/lib/accountPublicAccess.server";
import { handleToReadFor } from "@/lib/followListProjection.server";
import { followStore } from "@/lib/followStore";
import { normalizeHandle } from "@/lib/profiles";
import { assertServerEnv } from "@/lib/serverEnv";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
  SOCIAL_ROLLBACK_CODE,
  SOCIAL_ROLLBACK_ERROR,
} from "@/lib/socialLaunch";

assertServerEnv();

export async function GET(
  request: Request,
  { params }: { params: Promise<{ handle: string }> },
): Promise<Response> {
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
  if (!handle) return jsonNoStore({ lot: [] }, { status: 200 });

  try {
    const mutuals = await followStore().listMutuals(await handleToReadFor(access.actor, handle));
    // Withdrawn mutuals stay hidden from every reader, the owner included.
    const hidden = await withdrawnHandles(mutuals);
    const lot = mutuals.filter((entry) => !hidden.has(normalizeHandle(entry)));
    return jsonNoStore({ lot }, { status: 200 });
  } catch {
    return publicApiError("We couldn't load this group. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
