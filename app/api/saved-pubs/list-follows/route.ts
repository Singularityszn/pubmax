// Follow / unfollow another handle's named saved-pub list. Identity is still the
// self-asserted handle used by saved pubs, crawl authorship, and profile follows;
// this route does not pretend auth-backed ownership exists yet.

import { isLimited } from "@/lib/pintDrops";
import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { resolveMessageHandle } from "@/lib/messageAuth";
import { normalizeHandle } from "@/lib/profiles";
import { callerOwnedWithdrawnHandle, gateHandleAction } from "@/lib/profileOwnership";
import { profileStore } from "@/lib/profileStore";
import { profileHiddenFromCaller, readableProfileHandles } from "@/lib/profileVisibilityBoundary.server";
import { assertServerEnv } from "@/lib/serverEnv";
import {
  cleanListType,
  savedListFollowsStore,
  type SavedListFollowsStore,
} from "@/lib/savedPubsStore";
import { clientIp, hashIp, isSupabaseConfigured, requiresSupabaseStore } from "@/lib/supabase";
import { readString } from "@/lib/textClean";
import {
  isSocialFriendsLaunchEnabled,
  SOCIAL_FRIENDS_LAUNCH_ENV,
  SOCIAL_ROLLBACK_CODE,
  SOCIAL_ROLLBACK_ERROR,
} from "@/lib/socialLaunch";

assertServerEnv();

function store(ownHandle?: string): SavedListFollowsStore {
  return savedListFollowsStore(ownHandle);
}

function isSelfListFollow(followerHandle: string, ownerHandle: string): boolean {
  const follower = normalizeHandle(followerHandle);
  const owner = normalizeHandle(ownerHandle);
  return follower !== "" && follower === owner;
}

const privateAccount = () => publicApiError("This account is private.", "PRIVATE_ACCOUNT", 403);

export async function GET(request: Request): Promise<Response> {
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  const params = new URL(request.url).searchParams;
  const follower = normalizeHandle(params.get("follower") ?? "");
  const owner = normalizeHandle(params.get("owner") ?? "");
  const listType = cleanListType(params.get("listType"));

  try {
    const ownHandle =
      (await callerOwnedWithdrawnHandle(request, follower)) ??
      (await callerOwnedWithdrawnHandle(request, owner));
    if (owner && listType) {
      if (await profileHiddenFromCaller(request, owner)) return privateAccount();
      const [following, counts] = await Promise.all([
        follower
          ? store(ownHandle).isFollowingList(follower, owner, listType)
          : Promise.resolve(false),
        store(ownHandle).counts(owner, listType),
      ]);
      return jsonNoStore({ following, counts }, { status: 200 });
    }

    if (!follower) return jsonNoStore({ followedLists: [] }, { status: 200 });
    const profile = await profileStore().getByHandle(follower);
    if (profile && await profileHiddenFromCaller(request, profile)) return privateAccount();
    const followed = await store(ownHandle).listFollowedBy(profile ?? follower);
    const readable = await readableProfileHandles(request, followed.map((list) => list.ownerHandle));
    return jsonNoStore(
      { followedLists: followed.filter((list) => readable.has(list.ownerHandle)) },
      { status: 200 },
    );
  } catch {
    // Fail-soft read: followed lists are additive social context, not a reason to
    // break the saved view/profile.
    return owner && listType
      ? jsonNoStore(
          { status: "unavailable", following: null, counts: { followers: null, savedPubs: null } },
          { status: 200 },
        )
      : jsonNoStore({ status: "unavailable", followedLists: null }, { status: 200 });
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSocialFriendsLaunchEnabled(process.env[SOCIAL_FRIENDS_LAUNCH_ENV])) {
    return publicApiError(SOCIAL_ROLLBACK_ERROR, SOCIAL_ROLLBACK_CODE, 503);
  }
  const addressKey = `list-follow-ip:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Too many list follows, slow down.", "RATE_LIMITED", 429, { retryable: true });
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  // JWT-linked handle wins over a self-asserted body.follower when signed in.
  const follower = await resolveMessageHandle(request, readString(body.follower));
  if (!follower) {
    return publicApiError("Choose a handle in your account first.", "INVALID_REQUEST", 400);
  }

  const owner = normalizeHandle(readString(body.owner) ?? "");
  if (!owner) return publicApiError("Missing list author.", "INVALID_REQUEST", 400);

  const listType = cleanListType(body.listType);
  if (!listType) return publicApiError("Add a list name.", "INVALID_REQUEST", 400);

  if (isSelfListFollow(follower, owner)) {
    return publicApiError("You can't follow your own list.", "INVALID_REQUEST", 400);
  }

  const ownership = await gateHandleAction(request, follower);
  if (!ownership.allowed) {
    return publicApiErrorFromStatus(ownership.error, ownership.status);
  }

  const actorHash = hashIp(clientIp(request));
  if (await isLimited(`list-follow:${follower}`, `list-follow:${follower}:${actorHash}`)) {
    return publicApiError("Too many list follows, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  if (requiresSupabaseStore() && !isSupabaseConfigured()) {
    return publicApiError("List follow storage is not configured.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }

  const unfollow = readString(body.action) === "unfollow";
  try {
    const s = store();
    const hidden = await profileHiddenFromCaller(request, owner);
    if (hidden && !unfollow) return privateAccount();
    const following = unfollow
      ? !(await s.unfollowList(ownership.handle, owner, listType))
      : await s.followList(ownership.handle, owner, listType);
    if (!unfollow && !following) {
      return publicApiError("Profile not found.", "PROFILE_NOT_FOUND", 404);
    }
    const counts = hidden ? { followers: null, savedPubs: null } : await s.counts(owner, listType);
    return jsonNoStore({ following, counts }, { status: 200 });
  } catch {
    return publicApiError("List follow storage is unavailable.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
