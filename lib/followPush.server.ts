import "server-only";

import { isProfileWithdrawnFromPublic } from "@/lib/accountPublicAccess.server";
import { followStore } from "@/lib/followStore";
import { messageNotificationStore } from "@/lib/messageNotificationStore";
import { messageNotificationSenderAllowed } from "@/lib/messageNotifications.server";
import { messageAdultRefusal } from "@/lib/messageSafety.server";
import { isLimited } from "@/lib/pintDrops";
import type { ProfileRecord } from "@/lib/profileStore";
import { selectPushProvider } from "@/lib/pushProvider";
import { decodeWebPushSubscription } from "@/lib/webPushSubscription";

const HOUR = 60 * 60 * 1_000;

export async function notifyNewFollower(actor: ProfileRecord, recipient: ProfileRecord): Promise<void> {
  if (!actor.userId || !recipient.userId) return;
  const recipientId = recipient.userId;
  const store = messageNotificationStore();
  const [permitted, following, actorRefusal, recipientRefusal, actorWithdrawn, recipientWithdrawn] = await Promise.all([
    messageNotificationSenderAllowed(actor, recipient),
    followStore().isFollowing(actor.handle, recipient.handle),
    messageAdultRefusal(actor.userId),
    messageAdultRefusal(recipientId),
    isProfileWithdrawnFromPublic(actor),
    isProfileWithdrawnFromPublic(recipient),
  ]);
  if (!permitted || !following || actorRefusal || recipientRefusal || actorWithdrawn || recipientWithdrawn) return;

  const pairKey = `follow-push:${actor.id}:${recipient.id}`;
  if (await isLimited(pairKey, pairKey, 1, 24 * HOUR, { failClosed: true })) return;
  const actorKey = `follow-push:${actor.id}`;
  if (await isLimited(actorKey, actorKey, 10, HOUR, { failClosed: true })) return;

  const tokens = (await store.followerTargets(recipientId)).filter((token) => decodeWebPushSubscription(token));
  if (tokens.length === 0) return;
  const results = await selectPushProvider("web").send(tokens, {
    title: "New follower",
    body: "Open Activity to see who followed you.",
    threadId: "follows",
    data: { kind: "follow", url: "/activity" },
  });
  await Promise.allSettled(results.filter((result) => result.status === "invalid").map(({ token }) => store.removeToken(recipientId, token)));
}
