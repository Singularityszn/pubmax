import "server-only";

// ONE follow write, so a second caller cannot follow somebody differently.
//
// `/api/profiles/[handle]/follow` writes one edge and a starter pack writes a
// dozen, but a follow is a follow: same store, same idempotence, same "a new
// follow tells the person it happened". A copy of this in the pack route is
// exactly how the notification, or the idempotence, would drift.
//
// It reports whether the edge was NEW, which the single-target route does not
// need but a pack does: a follow-all owes the drinker an honest per-member line
// and "already following them" is not a failure. The store's insert result
// identifies the new edge, so concurrent retries cannot notify twice.
//
// Authorisation belongs to each caller. Direct and starter-pack follow routes
// use `resolveMessageHandle` + `gateHandleAction`.

import { followStore, isSelfFollow } from "@/lib/followStore";
import { notifyNewFollower } from "@/lib/followPush.server";
import { emitNotification } from "@/lib/notificationsStore";
import { isProfileWithdrawnFromPublic } from "@/lib/accountPublicAccess.server";
import { isProfileTombstoned, profileStore } from "@/lib/profileStore";
import { fireAndForgetPush } from "@/lib/pushSender";
import { socialMemoryBlocked } from "@/lib/socialBlockMemory";
import { socialRelationshipBetweenProfiles } from "@/lib/socialRelationships.server";
import { isSupabaseConfigured } from "@/lib/supabase";

export type FollowWriteResult = "followed" | "already" | "self" | "unavailable";

/**
 * Follow `target` as `follower`. Idempotent. A brand new edge notifies the
 * target, best-effort: `emitNotification` never throws and a failed
 * notification must never fail the follow.
 *
 * A REFUSAL AND AN OUTAGE ARE TWO FINDINGS. A target that is gone answers
 * `unavailable`, which the caller reports as itself; a store that could not
 * answer still throws, so it stays a retryable fault. And a read that could not
 * answer is not evidence of absence: only a DURABLE store's silence proves the
 * target does not exist, because the in-memory store a keyless build runs on
 * holds no profiles at all. A tombstone is refused whichever store said so.
 */
export async function followOnce(
  follower: string,
  target: string,
): Promise<FollowWriteResult> {
  const profiles = profileStore();
  const targetProfile = await profiles.getByHandle(target);
  if (isProfileTombstoned(targetProfile) || (await isProfileWithdrawnFromPublic(targetProfile))) return "unavailable";
  if (!targetProfile && isSupabaseConfigured()) return "unavailable";
  if (isSelfFollow(follower, target)) return "self";
  const followerProfile = await profiles.getByHandle(follower);
  if (followerProfile && targetProfile) {
    if (socialMemoryBlocked(followerProfile.id, targetProfile.id)) return "unavailable";
    if (isSupabaseConfigured()) {
      const relationship = await socialRelationshipBetweenProfiles(followerProfile.id, targetProfile.id);
      if (relationship === "blocked") return "unavailable";
      if (relationship === "unavailable") throw new Error("Could not check the follow relationship.");
    }
  }
  const store = followStore();
  const outcome = await store.followIfNew(follower, target);
  if (outcome !== "created") return outcome;
  await announceNewFollow(follower, target, followerProfile, targetProfile);
  return "followed";
}

type FollowProfile = Awaited<ReturnType<ReturnType<typeof profileStore>["getByHandle"]>>;

/**
 * Tell `target` that `follower` now follows them. Call it only for an edge
 * that was just created, so a replayed write never notifies twice.
 */
export async function announceNewFollow(
  follower: string,
  target: string,
  followerProfile?: FollowProfile,
  targetProfile?: FollowProfile,
): Promise<void> {
  const notified = await emitNotification({
    recipientHandle: target,
    actorHandle: follower,
    kind: "follow",
    subjectRef: follower,
  });
  if (!notified) return;
  const profiles = profileStore();
  const from = followerProfile ?? await profiles.getByHandle(follower);
  const to = targetProfile ?? await profiles.getByHandle(target);
  if (from && to) fireAndForgetPush(() => notifyNewFollower(from, to));
}
