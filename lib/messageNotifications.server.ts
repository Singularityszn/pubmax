import "server-only";

import { groupThreadName } from "@/lib/messageGroupThread";

import { bearerToken } from "@/lib/authServer";
import type { MessageDTO } from "@/lib/messages";
import { messagesStore } from "@/lib/messagesStore";
import { messageNotificationSessionFromToken } from "@/lib/messageNotificationSession";
import { messageNotificationStore } from "@/lib/messageNotificationStore";
import { readNativeMessagePushToken } from "@/lib/messagePushToken";
import { messageBlockRefusal } from "@/lib/messageSafety.server";
import { isProfileTombstoned, profileStore, type ProfileRecord } from "@/lib/profileStore";
import { sendPushToTokens } from "@/lib/pushSender";
import type { PushTokenInput } from "@/lib/pushTokenStore";
import { socialInteractionStore } from "@/lib/socialInteractionStore";

export async function messageNotificationSenderAllowed(sender: ProfileRecord, recipient: ProfileRecord): Promise<boolean> {
  if (!sender.userId || !recipient.userId || sender.userId === recipient.userId || isProfileTombstoned(sender) || isProfileTombstoned(recipient)) return false;
  const [refusal, relationship] = await Promise.all([
    messageBlockRefusal([sender.handle, recipient.handle]),
    socialInteractionStore().relationship({ accountId: recipient.userId, profileId: recipient.id, handle: recipient.handle }, sender.id),
  ]);
  return !refusal && !relationship.blocked && !relationship.muted;
}

export async function notifyMessageRecipients(message: MessageDTO): Promise<void> {
  if (message.unsent || message.flagged) return;
  const membership = await messagesStore().membership(message.conversationId);
  if (!membership?.handles.includes(message.senderHandle)) return;
  const sender = await profileStore().getByHandle(message.senderHandle);
  if (!sender?.userId || isProfileTombstoned(sender)) return;
  const store = messageNotificationStore();
  await Promise.allSettled(membership.handles.filter((handle) => handle !== sender.handle).map(async (handle) => {
    const recipient = await profileStore().getByHandle(handle);
    if (!recipient?.userId || recipient.userId === sender.userId || isProfileTombstoned(recipient)) return;
    const recipientId = recipient.userId;
    const prefs = await store.preferences(recipientId);
    if (!prefs.enabled || await store.muted(recipientId, message.conversationId)) return;
    if (!await messageNotificationSenderAllowed(sender, recipient)) return;
    const current = (await messagesStore().listMessages(message.conversationId, handle, { messageId: message.id }))?.[0];
    if (!current || current.unsent || current.flagged || (membership.kind === "direct" && current.read)) return;
    if (!await store.claim(recipientId, message.id)) return;
    const web: PushTokenInput[] = [];
    const native: PushTokenInput[] = [];
    for (const token of await store.targets(recipientId, message.conversationId)) {
      const target = readNativeMessagePushToken(token);
      if (target) native.push(target);
      else web.push({ platform: "web", token });
    }
    const threadId = `message:${message.conversationId}`;
    const data = { kind: "message", url: `/messages/${encodeURIComponent(message.conversationId)}` };
    await Promise.all([
      sendPushToTokens(web, {
        title: "New message", body: "Open PubMaxxing to read it.", threadId,
        data: { ...data, recipientId, messageId: message.id, preview: prefs.preview ? "1" : "0" },
      }, ({ token }) => store.removeToken(recipientId, token)),
      sendPushToTokens(native, {
        title: sender.displayName || `@${sender.handle}`, body: "New message", threadId, data,
      }, ({ platform, token }) => store.removeToken(recipientId, `${platform}:${token}`)),
    ]);
  }));
}

export async function resolveMessageNotificationPreview(token: string, recipientId: string, conversationId: string, messageId: string, sessionId: string): Promise<{ title: string; body: string } | null> {
  const store = messageNotificationStore();
  if (!await store.sessionActive(recipientId, sessionId) || !await store.previewAllowed(token, recipientId, messageId, sessionId)) return null;
  const prefs = await store.preferences(recipientId);
  if (!prefs.enabled || !prefs.preview || await store.muted(recipientId, conversationId)) return null;
  const handle = await profileStore().getHandleByUserId(recipientId);
  const recipient = handle ? await profileStore().getByHandle(handle) : null;
  const message = handle ? (await messagesStore().listMessages(conversationId, handle, { messageId }))?.[0] : null;
  if (!handle || !recipient || !message || message.unsent || message.flagged) return null;
  const sender = await profileStore().getByHandle(message.senderHandle);
  if (!sender || !await messageNotificationSenderAllowed(sender, recipient)) return null;
  const membership = await messagesStore().membership(conversationId);
  if (!membership?.handles.includes(handle)) return null;
  const title = membership.kind === "group"
    ? groupThreadName(membership.title, membership.handles, handle)
    : `@${sender.handle}`;
  return { title, body: Array.from(new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(message.body.trim()), ({ segment }) => segment).slice(0, 80).join("") || "Sent an attachment." };
}

// The caller must first verify this request’s bearer with callerUserId.
export function messageNotificationSessionId(request: Request, verifiedUserId: string): string | null {
  return messageNotificationSessionFromToken(bearerToken(request), verifiedUserId);
}
