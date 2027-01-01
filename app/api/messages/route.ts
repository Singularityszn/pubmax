// Messaging inbox + conversation open/send (PRD E4 / Wave I2).
//   GET  ?handle=<handle>              → { conversations: ConversationDTO[], status }
//   POST { action:"open", handle, other }          → { conversationId }
//   POST { action:"send", handle, other, body }    → { message }   (opens if needed)
//
// IDENTITY (Wave I2). DMs require a signed-in actor. Prefer the auth-linked
// handle when the JWT's user owns a profile; otherwise the asserted handle may
// be claimed on first write via gateHandleAction. A read is allowed only when
// that account owns the handle: an unowned row and a tombstone are refused
// the same way as a handle owned by somebody else. Unsigned requests with an
// asserted handle get 401. An unsigned inbox request without a handle returns
// an empty ready inbox so the page can render.
// The store still enforces the participant check; the DB denies all anon access
// (RLS-on / no-policy, migration 0019).
//
// A failed linked-profile or ownership lookup returns a retryable 503 before
// the inbox read. Message-store reads carry their own `status`: `degraded`
// means a read could not run, rather than that there are no conversations.
// EVERY write action is rate-limited per handle (~20/min)
// by one limiter above the action switch, and a recipient handle must resolve to
// a live profile before any conversation row is written. A block in either
// direction (or between any two members of a new group) refuses with one
// sentence that names nobody.

import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { requireLinkedActor } from "@/lib/messageAuth";
import {
  cleanGroupTitle,
  GROUP_MAX_MEMBERS,
  GROUP_MEMBER_UNKNOWN_LINE,
  GROUP_TOO_LARGE_LINE,
  GROUP_TOO_SMALL_LINE,
  normalizeGroupMembers,
} from "@/lib/messageGroupThread";
import { broadcastMessageSent, deferMessagesSignal } from "@/lib/messagesBroadcast.server";
import { notifyMessageRecipients } from "@/lib/messageNotifications.server";
import { attachParticipantCards } from "@/lib/messageParticipantCards.server";
import {
  messageSuspendedRefusal,
  messageBlockRefusal,
  messageMatesRefusal,
  messageNewPairMatesRefusal,
} from "@/lib/messageSafety.server";
import { messagesStore, visiblePlanChats } from "@/lib/messagesStore";
import { friendInviteRefusal } from "@/lib/friendAvailability.server";
import { groupNightView } from "@/lib/groupNightView";
import { isPlanId } from "@/lib/planId";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import { normalizeHandle } from "@/lib/profiles";
import { gateHandleAction } from "@/lib/profileOwnership";
import {
  isProfileTombstoned,
  profileStore,
  type ProfileRecord,
} from "@/lib/profileStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { isSocialPostId } from "@/lib/socialPostPermalink";
import { readSocialStory } from "@/lib/socialStoryStore.server";
import { clientIp, hashIp } from "@/lib/supabase";
import { readString } from "@/lib/textClean";

assertServerEnv();

const SEND_LIMIT = 20;
const SEND_WINDOW_MS = 60_000;

export async function GET(request: Request): Promise<Response> {
  const asserted = new URL(request.url).searchParams.get("handle") ?? "";
  const actor = await requireLinkedActor(request, asserted);
  if (!actor.ok) {
    if (actor.status === 503) {
      return publicApiErrorFromStatus(actor.error, actor.status);
    }
    // No JWT and no handle → empty inbox so the page still renders.
    if (!asserted.trim()) {
      return jsonNoStore({ conversations: [], status: "ready" }, { status: 200 });
    }
    return publicApiErrorFromStatus(actor.error, actor.status);
  }
  const handle = actor.handle;
  if (!handle) return jsonNoStore({ conversations: [], status: "ready" }, { status: 200 });

  const ownership = await gateHandleAction(request, handle, actor.userId, {
    requireAccountOwner: true,
  });
  if (!ownership.allowed) {
    return publicApiErrorFromStatus(ownership.error, ownership.status);
  }
  // A read that COULD NOT RUN is not an empty inbox. The rows and how well they
  // were read travel together, and the surface words the difference.
  const planId = new URL(request.url).searchParams.get("planId");
  if (planId !== null) {
    if (asserted && normalizeHandle(asserted) !== handle) return publicApiError("Check your account.", "FORBIDDEN", 403);
    if (!isPlanId(planId)) return publicApiError("Choose a Plan.", "INVALID_REQUEST", 400);
    try {
      return jsonNoStore({ chats: await visiblePlanChats(handle, planId) });
    } catch {
      return publicApiError("We couldn't check your chats. Try again.", "UNAVAILABLE", 503, { retryable: true });
    }
  }
  const inbox = await messagesStore().listConversations(handle);
  return jsonNoStore(
    {
      conversations: await attachParticipantCards(inbox.conversations),
      status: inbox.status,
    },
    { status: 200 },
  );
}

export async function POST(request: Request): Promise<Response> {
  // Solo-operator emergency freeze (U15): opening a thread and sending a DM are
  // social writes. (Message reporting lives on /api/messages/[id] and stays open.)
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;
  const addressKey = `messages-ip:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });

  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const action = readString(body.action);
  const actor = await requireLinkedActor(request, readString(body.handle) ?? "");
  if (!actor.ok) {
    return publicApiErrorFromStatus(actor.error, actor.status);
  }
  const handle = actor.handle;
  if (!handle) return publicApiError("Add your handle.", "INVALID_REQUEST", 400);

  // A GROUP IS OPENED WHOLE, so it names its members up front and takes its own
  // branch before the 1:1 door's `other` is read. Everything below it — the one
  // limiter, the ownership gate, the live-profile check — applies to both.
  const openingGroup = action === "open-group";
  const other = openingGroup ? "" : normalizeHandle(readString(body.other) ?? "");
  if (!openingGroup) {
    if (!other) return publicApiError("Add their handle.", "INVALID_REQUEST", 400);
    if (handle === other) {
      return publicApiError("You can't message yourself.", "INVALID_REQUEST", 400);
    }
  }

  // ONE limiter, ABOVE the action switch AND above the ownership read it would
  // otherwise pay for. It used to sit inside `send` alone, so `open` - which
  // upserts a conversations row per distinct pair - was unbounded, and the
  // tree-wide "every mutating route consults isLimited" fence could not see the
  // gap because the file called it somewhere. Anything added below is bounded
  // by construction.
  const key = `msg-write:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, SEND_LIMIT, SEND_WINDOW_MS)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const ownership = await gateHandleAction(request, handle, actor.userId);
  if (!ownership.allowed) {
    return publicApiErrorFromStatus(ownership.error, ownership.status);
  }

  // A suspended account opens and sends nothing (0224).
  const suspended = await messageSuspendedRefusal(handle);
  if (suspended) return suspended;

  // A conversation is opened WITH somebody. A handle nobody holds is not
  // somebody, and accepting one minted a durable row per fabricated name.
  if (action === "open" || action === "send") {
    let recipient: ProfileRecord | null;
    try {
      recipient = await profileStore().getByHandle(other);
    } catch {
      return publicApiError("Something went wrong. Try again.", "UNAVAILABLE", 503, {
        retryable: true,
      });
    }
    if (!recipient || isProfileTombstoned(recipient)) {
      return publicApiError("We couldn't find that person.", "NOT_FOUND", 404);
    }
    // A block in EITHER direction closes the door, and the refusal names
    // nobody: the sender is never told which side set it.
    const blockRefusal = await messageBlockRefusal([handle, other]);
    if (blockRefusal) return blockRefusal;
    const matesRefusal = await messageNewPairMatesRefusal(handle, other);
    if (matesRefusal) return matesRefusal;
  }

  const store = messagesStore();

  if (openingGroup) return openGroup(handle, body, store);

  if (action === "open") {
    const conversationId = await store.openConversation(handle, other);
    if (!conversationId) {
      return publicApiError("We couldn't open that conversation. Try again.", "UNAVAILABLE", 503, { retryable: true });
    }
    return jsonNoStore({ conversationId }, { status: 200 });
  }

  if (action === "send") {
    return sendDirectMessage(request, body, store, handle, other);
  }

  return publicApiError("Unknown action.", "INVALID_REQUEST", 400);
}

async function storyReplyRefusal(request: Request, storyId: unknown, handle: string, recipient: string) {
  const missing = () => publicApiError("Story not found.", "NOT_FOUND", 404);
  if (!isSocialPostId(storyId)) return missing();
  try {
    const access = await requireVerifiedSocialActor(request);
    if (!access.ok || access.actor.handle !== handle) return missing();
    const story = await readSocialStory(access.actor, storyId);
    return story && !story.owned && story.authorHandle === recipient && story.state === "approved" ? null : missing();
  } catch {
    return publicApiError("We couldn't send that reply. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}

async function sendDirectMessage(request: Request, body: Record<string, unknown>, store: ReturnType<typeof messagesStore>, handle: string, other: string) {
  const text = readString(body.body);
  if (!text) return publicApiError("Write a message.", "INVALID_REQUEST", 400);
  let messageBody = text;
  if (body.storyId !== undefined) {
    const refusal = await storyReplyRefusal(request, body.storyId, handle, other);
    if (refusal) return refusal;
    messageBody = `Reply to your story: ${text}`;
  }
  if (body.sourceAvailability !== undefined) {
    if (body.handle !== handle) return publicApiError("Check your account.", "FORBIDDEN", 403);
    const refusal = await friendInviteRefusal(request, handle, other, body.sourceAvailability);
    if (refusal) return refusal;
  }
  if (body.sourceGroup !== undefined) {
    if (normalizeHandle(readString(body.handle) ?? "") !== handle) return publicApiError("Check your account.", "FORBIDDEN", 403);
    const id = readString(body.sourceGroup);
    const group = id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) ? await store.membership(id) : null;
    if (!group || !id || !groupNightView({ ...group, id }, handle, [other])?.invitees.length) {
      return publicApiError("Check who’s still in the group.", "FORBIDDEN", 403);
    }
  }
  const conversationId = await store.openConversation(handle, other);
  if (!conversationId) return publicApiError("We couldn't open that conversation. Try again.", "UNAVAILABLE", 503, { retryable: true });
  const sent = await store.send(conversationId, handle, messageBody, undefined, {
    clientMessageId: readString(body.clientMessageId) ?? undefined,
  });
  if (!sent) return publicApiError("We couldn't send that message. Try again.", "UNAVAILABLE", 503, { retryable: true });
  deferMessagesSignal(async () => {
    await Promise.allSettled([broadcastMessageSent(conversationId, [handle, other]), notifyMessageRecipients(sent.message)]);
  });
  return jsonNoStore({ message: sent.message, conversationId }, { status: 201 });
}

/**
 * Opening a GROUP thread. A group is opened WHOLE, so its members are named up
 * front and every one of them must be somebody: a group minted around a
 * fabricated handle is a durable row with a person in it who does not exist,
 * and the thread would name them for ever.
 */
async function openGroup(
  handle: string,
  body: Record<string, unknown>,
  store: ReturnType<typeof messagesStore>,
): Promise<Response> {
  const members = normalizeGroupMembers(handle, body.participants);
  if (!members) {
    // The caps are the only two ways a list can be wrong here, and they owe
    // different sentences: one says add somebody, the other says take one off.
    const named = Array.isArray(body.participants) ? body.participants.length : 0;
    return publicApiError(
      named >= GROUP_MAX_MEMBERS ? GROUP_TOO_LARGE_LINE : GROUP_TOO_SMALL_LINE,
      "INVALID_REQUEST",
      400,
    );
  }
  for (const member of members) {
    if (member === handle) continue;
    let profile: ProfileRecord | null;
    try {
      profile = await profileStore().getByHandle(member);
    } catch {
      return publicApiError("Something went wrong. Try again.", "UNAVAILABLE", 503, {
        retryable: true,
      });
    }
    if (!profile || isProfileTombstoned(profile)) {
      return publicApiError(GROUP_MEMBER_UNKNOWN_LINE, "NOT_FOUND", 404);
    }
  }
  // A group is refused whole when ANY two of its people have a block between
  // them, with the same sentence a pair gets, so it names nobody.
  const blockRefusal = await messageBlockRefusal([handle, ...members]);
  if (blockRefusal) return blockRefusal;
  const matesRefusal = await messageMatesRefusal(handle, members);
  if (matesRefusal) return matesRefusal;
  const opened = await store.openGroupConversation(
    handle,
    members,
    cleanGroupTitle(body.title),
  );
  if (opened.status === "invalid") {
    return publicApiError(GROUP_TOO_SMALL_LINE, "INVALID_REQUEST", 400);
  }
  if (opened.status === "unavailable") {
    return publicApiError("We couldn't start that group. Try again.", "UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  return jsonNoStore({ conversationId: opened.conversationId, members }, { status: 201 });
}
