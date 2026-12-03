import "server-only";

import { isProfileWithdrawnFromPublic } from "@/lib/accountPublicAccess.server";
import { followStore } from "@/lib/followStore";
import { messageNotificationStore } from "@/lib/messageNotificationStore";
import { messageNotificationSenderAllowed } from "@/lib/messageNotifications.server";
import { readNativeMessagePushToken } from "@/lib/messagePushToken";
import { messageAdultRefusal } from "@/lib/messageSafety.server";
import { isLimited } from "@/lib/pintDrops";
import type { ProfileRecord } from "@/lib/profileStore";
import { sendPushToTokens } from "@/lib/pushSender";
import type { PushTokenInput } from "@/lib/pushTokenStore";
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

  const web: PushTokenInput[] = [];
  const native: PushTokenInput[] = [];
  for (const token of await store.followerTargets(recipientId)) {
    const target = readNativeMessagePushToken(token);
    if (target) native.push(target);
    else if (decodeWebPushSubscription(token)) web.push({ platform: "web", token });
  }
  const threadId = "follows";
  await Promise.all([
    sendPushToTokens(web, {
      title: "New follower",
      body: "Open Activity to see who followed you.",
      threadId,
      data: { kind: "follow", url: "/activity" },
    }, ({ token }) => store.removeToken(recipientId, token)),
    sendPushToTokens(native, {
      title: actor.displayName || `@${actor.handle}`,
      body: "New follower",
      threadId,
      data: { kind: "follow", url: `/u/${actor.handle}` },
    }, ({ platform, token }) => store.removeToken(recipientId, `${platform}:${token}`)),
  ]);
}
