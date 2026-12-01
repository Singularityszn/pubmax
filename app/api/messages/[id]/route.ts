// A single conversation's thread (PRD E4 / Wave I2).
//   GET  ?handle=<handle>[&beforeSequence=<sequence>]    → { messages: MessageDTO[], hasOlderMessages, conversation? }
//   POST { action:"send", handle, body, clientMessageId?, ...attachment } → { message }
//   POST multipart { post: <send json>, photo: <file> }→ { message }
//   POST { action:"report", handle, messageId }        → { flagged: boolean }
//   POST { action:"unsend", handle, messageId }        → { unsent: true, messageId }
//   POST { action:"delete", handle, throughMessageId }  → { deleted: true }
//   throughMessageId is a message ID, or null for an empty snapshot.
//   POST { action:"leave",  handle }                   → { left: true, line }
//
// Wave I2: requires a signed-in linked actor (401 without JWT). Linked-handle
// ownership still collapses 403 → 404 so the endpoint never confirms a private
// thread exists to an outsider.
//
// `lib/messageAttachments.ts` owns the supported attachment kinds. A message
// carries at most one. A photo takes the owned-image journey - staging, EXIF strip,
// advisory scan, Blob write, write-side proof - through
// `lib/messagePhotoMedia.server.ts`, so refused bytes never reach a serving key
// and a mangled write is refused while the sender is still here to be told. The
// pub stores an id and nothing else; its name, area and any figure it is allowed
// to print are resolved on the READ path, because a price frozen into a message
// is an undated claim nobody can correct.

import { MESSAGE_PHOTO_LIMIT, MESSAGE_PHOTO_WINDOW_MS } from "@/lib/messagePhotoBudget";
import { publicApiError, publicApiErrorFromStatus } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedFormData, boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { log } from "@/lib/log";
import {
  isMessageVenueId,
  MESSAGE_PHOTO_REFUSED_LINE,
  readMessageContactHandle,
  readMessageEventPlanId,
  type MessageAttachmentWrite,
} from "@/lib/messageAttachments";
import { requireLinkedActor } from "@/lib/messageAuth";
import { notifyMessageRecipients } from "@/lib/messageNotifications.server";
import { changeGroupDetails, readGroupPhoto } from "@/lib/messageGroupDetails.server";
import { GROUP_LEFT_LINE, isGroupDetailsAction } from "@/lib/messageGroupThread";
import {
  cleanPollOptions,
  cleanPollQuestion,
  POLL_INVALID_LINE,
  POLL_VOTE_FAILED_LINE,
} from "@/lib/messagePoll";
import {
  broadcastMessageSent,
  broadcastMessagesRead,
  deferMessagesSignal,
} from "@/lib/messagesBroadcast.server";
import {
  discardStagedMessagePhoto,
  MESSAGE_PHOTO_MAX_BYTES,
  MessagePhotoError,
  prepareMessagePhoto,
  promoteStagedMessagePhoto,
  signMessagePhotoObject,
  stagePreparedMessagePhoto,
  type StagedMessagePhoto,
} from "@/lib/messagePhotoMedia.server";
import { messagePhotoRouteDeps } from "@/lib/messagePhotoRoute.server";
import { CHAT_DELETE_FAILED_LINE, MESSAGE_UNSEND_FAILED_LINE } from "@/lib/messageRemovals";
import { attachMessageAttachmentCards } from "@/lib/messageAttachmentCards.server";
import { isMember, type ConversationMembership, type MessageDTO } from "@/lib/messages";
import { MAX_MESSAGES, MessageReadUnavailableError, messagesStore } from "@/lib/messagesStore";
import { messageAdultRefusal, messageBlockRefusal, messageSuspendedRefusal } from "@/lib/messageSafety.server";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import { gateHandleAction } from "@/lib/profileOwnership";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { readString } from "@/lib/textClean";
import { scanUploadedImage } from "@/lib/uploadedImageScan.server";

assertServerEnv();

const SEND_LIMIT = 20;
const SEND_WINDOW_MS = 60_000;

/** A photo costs a safety scan, which is a paid call anyone with a thread can
 *  spend. So the photo budget is its own, it is tighter than the text budget,
 *  and it fails CLOSED: a limiter we cannot reach refuses rather than handing
 *  the provider bill to whoever asks. */
const PHOTO_LIMIT = MESSAGE_PHOTO_LIMIT;
const PHOTO_WINDOW_MS = MESSAGE_PHOTO_WINDOW_MS;

/** Answering a poll costs one small write and no paid call, so the budget is
 *  looser than a send's — but it is a budget, because every mutating route
 *  consults `isLimited`. */
const VOTE_LIMIT = 60;
const VOTE_WINDOW_MS = 60_000;

type Ctx = { params: Promise<{ id: string }> };

/** What every action past the ownership gate is handed. */
type ThreadActionInput = {
  conversationId: string;
  handle: string;
  body: Record<string, unknown>;
  store: ReturnType<typeof messagesStore>;
};

function photoError(error: unknown): Response {
  if (error instanceof MessagePhotoError) {
    const status =
      error.code === "TOO_LARGE" ? 413 : error.code === "STORAGE_UNAVAILABLE" ? 503 : 400;
    return publicApiError(error.message, error.code, status, {
      retryable: error.code === "STORAGE_UNAVAILABLE",
    });
  }
  return publicApiError("Photo could not be processed.", "PROCESSING_FAILED", 400);
}

/** The multipart body a composer sends: one JSON part and one file. */
async function parsePhotoUpload(
  request: Request,
): Promise<{ input: Record<string, unknown>; photo: File } | null> {
  try {
    const form = await boundedFormData(request, MESSAGE_PHOTO_MAX_BYTES + 64 * 1024);
    if ([...form.keys()].some((key) => key !== "post" && key !== "photo")) return null;
    const postParts = form.getAll("post");
    const photoParts = form.getAll("photo");
    if (postParts.length !== 1 || typeof postParts[0] !== "string") return null;
    if (photoParts.length !== 1 || !(photoParts[0] instanceof File)) return null;
    const parsed: unknown = JSON.parse(postParts[0]);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return { input: parsed as Record<string, unknown>, photo: photoParts[0] };
  } catch {
    return null;
  }
}

/**
 * `Server-Timing` for the thread read, so a slow open can be read off the
 * network panel as auth, gate or store rather than guessed at. Durations only;
 * no identity rides in a header.
 */
function serverTiming(marks: Array<[string, number]>): string {
  return marks.map(([name, ms]) => `${name};dur=${Math.max(0, Math.round(ms))}`).join(", ");
}

async function readThread(
  store: ReturnType<typeof messagesStore>,
  id: string,
  handle: string,
  beforeSequence?: string,
): Promise<MessageDTO[] | null | Response> {
  try {
    return await store.listMessages(id, handle, { beforeSequence, recordRead: true });
  } catch (error) {
    if (!(error instanceof MessageReadUnavailableError)) throw error;
    return publicApiError(error.message, "UNAVAILABLE", 503, { retryable: true });
  }
}

export async function GET(request: Request, { params }: Ctx): Promise<Response> {
  const started = performance.now();
  const { id } = await params;
  const query = new URL(request.url).searchParams;
  const beforeSequence = query.get("beforeSequence") ?? undefined;
  if (beforeSequence !== undefined && (!/^[1-9]\d{0,18}$/.test(beforeSequence) || BigInt(beforeSequence) > BigInt("9223372036854775807"))) {
    return publicApiError("Refresh the chat and try again.", "INVALID_REQUEST", 400);
  }
  const asserted = query.get("handle") ?? "";
  const actor = await requireLinkedActor(request, asserted);
  if (!actor.ok) {
    return publicApiErrorFromStatus(actor.error, actor.status);
  }
  const handle = actor.handle;
  if (!handle) return publicApiError("Add your handle.", "INVALID_REQUEST", 400);
  const authDone = performance.now();

  // The bearer was verified once above; the gate takes that answer rather than
  // asking the auth server a second time on the same request. A thread read
  // requires the caller's account to own the handle, same as the inbox.
  const ownership = await gateHandleAction(request, handle, actor.userId, {
    requireAccountOwner: true,
  });
  if (!ownership.allowed) {
    if (ownership.status === 403) {
      return publicApiError("Conversation not found.", "NOT_FOUND", 404);
    }
    return publicApiErrorFromStatus(ownership.error, ownership.status);
  }
  const gateDone = performance.now();

  const store = messagesStore();
  const photoGeneration = query.get("groupPhoto");
  if (photoGeneration !== null) return readGroupPhoto({ conversationId: id, handle, store }, photoGeneration);
  // The rows and WHO IS IN THE THREAD together. The header has to be able to
  // name a group by its title or its people, and a thread with no message in it
  // has no row to read a name off — which is why it used to fetch the WHOLE
  // inbox from the browser just to learn one handle.
  const [messages, membership] = await Promise.all([
    readThread(store, id, handle, beforeSequence),
    store.membership(id),
  ]);
  if (messages instanceof Response) return messages;
  if (messages === null) {
    return publicApiError("Conversation not found.", "NOT_FOUND", 404);
  }
  // Reading the thread is what marks what was waiting as read, and only when
  // something WAS waiting: the ordinary poll of a quiet thread writes nothing.
  // A read signal refreshes the thread. Receipt eligibility belongs to
  // messageReadState in lib/messageTimeline.ts.
  const unreadReceived = messages.some((m) => !m.read && m.senderHandle !== handle);
  if (unreadReceived) {
    const marked = await store.markRead(id, handle);
    if (marked > 0) deferMessagesSignal(() => broadcastMessagesRead(id));
  }
  const readDone = performance.now();
  return jsonNoStore(
    {
      messages: await attachMessageAttachmentCards(messages),
      hasOlderMessages: messages.length === MAX_MESSAGES,
      // A membership we could not read is ABSENT rather than guessed: the
      // header keeps its neutral word instead of naming the wrong thread.
      ...(membership && isMember(membership, handle)
        ? {
            conversation: {
              id,
              kind: membership.kind,
              members: membership.handles,
              ...(membership.title ? { title: membership.title } : {}),
              ...(membership.photoGeneration ? { photoGeneration: membership.photoGeneration } : {}),
            },
          }
        : {}),
    },
    {
      status: 200,
      headers: {
        "Server-Timing": serverTiming([
          ["auth", authDone - started],
          ["gate", gateDone - authDone],
          ["read", readDone - gateDone],
        ]),
      },
    },
  );
}

export async function POST(request: Request, { params }: Ctx): Promise<Response> {
  const { id } = await params;
  const addressKey = `message-thread-ip:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  const contentType = (request.headers.get("Content-Type") ?? "").toLowerCase();
  const multipart = contentType.startsWith("multipart/form-data");

  let body: Record<string, unknown>;
  let photo: File | null = null;
  if (multipart) {
    const submitted = await parsePhotoUpload(request);
    if (!submitted) {
      return publicApiError("Attach one photo and its message.", "INVALID_REQUEST", 400);
    }
    body = submitted.input;
    photo = submitted.photo;
  } else {
    try {
      body = requireJsonObject(await boundedJson(request));
    } catch (error) {
      if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
      return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
    }
  }

  const action = readString(body.action);
  const actor = await requireLinkedActor(request, readString(body.handle) ?? "");
  if (!actor.ok) {
    return publicApiErrorFromStatus(actor.error, actor.status);
  }
  const handle = actor.handle;
  if (!handle) return publicApiError("Add your handle.", "INVALID_REQUEST", 400);

  const ownership = await gateHandleAction(request, handle, actor.userId);
  if (!ownership.allowed) {
    if (ownership.status === 403) {
      return publicApiError("Conversation not found.", "NOT_FOUND", 404);
    }
    return publicApiErrorFromStatus(ownership.error, ownership.status);
  }

  const store = messagesStore();

  if (isGroupDetailsAction(action)) {
    return changeGroupDetails({ conversationId: id, handle, store, userId: actor.userId, body, photo });
  }

  if (!multipart && action === "report") {
    const messageId = readString(body.messageId);
    if (!messageId) return publicApiError("Missing message id.", "INVALID_REQUEST", 400);
    const thread = await readThread(store, id, handle);
    if (thread instanceof Response) return thread;
    if (thread === null) {
      return publicApiError("Conversation not found.", "NOT_FOUND", 404);
    }
    // Reporting stays open under the freeze, but it is still a write, so it
    // takes a budget of its own rather than the send budget. It is spent only
    // once the participation read has answered, so a failed read writes nothing.
    const reportKey = `msg-report:${handle}:${hashIp(clientIp(request))}`;
    if (await isLimited(reportKey, reportKey, SEND_LIMIT, SEND_WINDOW_MS)) {
      return publicApiError("Too many reports, slow down.", "RATE_LIMITED", 429, {
        retryable: true,
      });
    }
    const flagged = await store.report(id, messageId, handle);
    return jsonNoStore({ flagged }, { status: 200 });
  }

  // ANSWERING A POLL IS NOT SENDING A MESSAGE, and neither is leaving a group,
  // unsending a message or deleting a chat: none of them adds words anybody
  // reads, so none takes the send budget or the social freeze (taking your own
  // words back stays open under a freeze). Each is still a WRITE, so each takes
  // a limiter of its own.
  const quietWrite = multipart || !action ? undefined : QUIET_WRITES.get(action);
  if (quietWrite) return quietWrite(request, { conversationId: id, handle, body, store });

  if (action !== "send") {
    return publicApiError("Unknown action.", "INVALID_REQUEST", 400);
  }

  // Solo-operator emergency freeze (U15): sending is a social write. The
  // `report` branch above returns first, so reporting a message stays OPEN.
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;

  const key = `msg-send:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, SEND_LIMIT, SEND_WINDOW_MS)) {
    return publicApiError("Too many messages, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }

  // Sending asks the one adult gate, like opening does.
  const adultRefusal = await messageAdultRefusal(actor.userId);
  if (adultRefusal) return adultRefusal;
  const suspended = await messageSuspendedRefusal(handle);
  if (suspended) return suspended;

  const blockRefusal = await directThreadBlockRefusal(store, id, handle);
  if (blockRefusal) return blockRefusal;

  const messageBody = readString(body.body) ?? "";
  const clientMessageId = readString(body.clientMessageId) ?? undefined;

  if (photo) {
    return sendPhoto(request, { conversationId: id, handle, messageBody, photo, store, clientMessageId });
  }

  const parsed = readSendAttachment(body);
  if (parsed instanceof Response) return parsed;
  const attachment = parsed;

  if (!messageBody && !attachment) {
    return publicApiError("Write a message.", "INVALID_REQUEST", 400);
  }

  const sent = await store.send(id, handle, messageBody, attachment, {
    clientMessageId,
  });
  if (!sent) {
    return publicApiError("Conversation not found.", "NOT_FOUND", 404);
  }
  signalSent(id, sent.membership, sent.message);
  return jsonNoStore(
    { message: (await attachMessageAttachmentCards([sent.message]))[0] },
    { status: 201 },
  );
}

/**
 * A BLOCK CLOSES A DIRECT THREAD BOTH WAYS. Only a member's own direct thread
 * is checked here: an outsider falls through to the send, which answers the
 * same 404 it always did, so this refusal never confirms a thread exists. A
 * group was checked whole when it was opened; a block set later inside a group
 * is left to the leave and report doors, because silencing a member there
 * would also tell the group who blocked whom.
 */
async function directThreadBlockRefusal(
  store: ReturnType<typeof messagesStore>,
  conversationId: string,
  handle: string,
): Promise<Response | null> {
  const membership = await store.membership(conversationId);
  if (!membership || membership.kind !== "direct" || !membership.handles.includes(handle)) {
    return null;
  }
  return messageBlockRefusal(membership.handles);
}

/**
 * WHAT RIDES WITH ONE SEND, read off an untrusted body.
 *
 * EVERY POINTING KIND STORES AN ID AND NOTHING ELSE. No coordinate of any kind
 * rides here (the viewer-coordinate egress law is untouched), no name, no face
 * and no time: the card is resolved on the READ path, so a rename reads
 * correctly in an old thread and a moved plan is never quoted back out of one.
 * A poll points at nothing, so it carries its own ballot.
 *
 * AT MOST ONE, and naming two is a refusal rather than a silent pick: a
 * composer that sends a pub and a poll together has a bug in it, and choosing
 * for it would hide the bug in somebody's thread.
 */
function readSendAttachment(
  body: Record<string, unknown>,
): MessageAttachmentWrite | undefined | Response {
  const named = [body.venueId, body.contactHandle, body.planId, body.poll].filter(
    (value) => value !== undefined && value !== null,
  ).length;
  if (named > 1) {
    return publicApiError("One attachment at a time.", "INVALID_REQUEST", 400);
  }

  const venueId = readString(body.venueId);
  if (venueId !== undefined) {
    if (!isMessageVenueId(venueId)) {
      return publicApiError("Choose a pub.", "INVALID_REQUEST", 400);
    }
    return { kind: "venue", venueId };
  }
  if (body.contactHandle !== undefined && body.contactHandle !== null) {
    const contactHandle = readMessageContactHandle(body.contactHandle);
    if (!contactHandle) {
      return publicApiError("Choose a handle to share.", "INVALID_REQUEST", 400);
    }
    return { kind: "contact", handle: contactHandle };
  }
  if (body.planId !== undefined && body.planId !== null) {
    const planId = readMessageEventPlanId(body.planId);
    if (!planId) {
      return publicApiError("Choose a plan to share.", "INVALID_REQUEST", 400);
    }
    return { kind: "event", planId };
  }
  if (body.poll !== undefined && body.poll !== null) {
    const poll = body.poll as Record<string, unknown>;
    const question = cleanPollQuestion(poll?.question);
    const options = cleanPollOptions(poll?.options);
    if (!question || !options) {
      return publicApiError(POLL_INVALID_LINE, "INVALID_REQUEST", 400);
    }
    return { kind: "poll", question, options };
  }
  return undefined;
}

/**
 * One answer to one poll. ONE refusal covers an unknown conversation, an
 * outsider, a message that is not a poll and an option the ballot does not
 * carry, so it says nothing about which of them it was.
 */
async function voteOnPoll(request: Request, input: ThreadActionInput): Promise<Response> {
  const { conversationId, handle, body, store } = input;
  const messageId = readString(body.messageId);
  if (!messageId) return publicApiError("Missing message id.", "INVALID_REQUEST", 400);
  const key = `msg-vote:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, VOTE_LIMIT, VOTE_WINDOW_MS)) {
    return publicApiError("Too many taps, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }
  const optionIndex = typeof body.optionIndex === "number" ? body.optionIndex : Number.NaN;
  const poll = await store.votePoll(conversationId, messageId, handle, optionIndex);
  if (!poll) return publicApiError(POLL_VOTE_FAILED_LINE, "NOT_FOUND", 404);
  return jsonNoStore({ poll }, { status: 200 });
}

/**
 * Leaving a group. A DIRECT conversation answers the same 404 an outsider
 * gets: half of two people's record of talking to each other is not the
 * leaver's to take away.
 */
async function leaveGroup(request: Request, input: ThreadActionInput): Promise<Response> {
  const { conversationId, handle, store } = input;
  const key = `msg-leave:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, SEND_LIMIT, SEND_WINDOW_MS)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }
  const outcome = await store.leaveGroupConversation(conversationId, handle);
  if (outcome === "left") return jsonNoStore({ left: true, line: GROUP_LEFT_LINE });
  if (outcome === "unavailable") {
    return publicApiError("Couldn't leave that group just now.", "UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  return publicApiError("Conversation not found.", "NOT_FOUND", 404);
}

/**
 * Unsending one message, for everybody in the thread. ONE refusal covers an
 * unknown id, an outsider and somebody else's message, so it never says which.
 * A photo's bytes are deleted once the row no longer points at them; a delete
 * that fails leaves bytes nothing can serve, so it is logged, not refused.
 */
async function unsendMessage(request: Request, input: ThreadActionInput): Promise<Response> {
  const { conversationId, handle, body, store } = input;
  const messageId = readString(body.messageId);
  if (!messageId) return publicApiError("Missing message id.", "INVALID_REQUEST", 400);
  const key = `msg-unsend:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, SEND_LIMIT, SEND_WINDOW_MS)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }
  const outcome = await store.unsendMessage(conversationId, messageId, handle);
  if (outcome.status === "not-found") {
    return publicApiError("Message not found.", "NOT_FOUND", 404);
  }
  if (outcome.status === "unavailable") {
    return publicApiError(MESSAGE_UNSEND_FAILED_LINE, "UNAVAILABLE", 503, { retryable: true });
  }
  if (outcome.photoObjectKey) {
    try {
      await messagePhotoRouteDeps().storage.remove([outcome.photoObjectKey]);
    } catch (error) {
      log("warn", "message_photo.unsend_cleanup_failed", {
        conversationId,
        objectPath: outcome.photoObjectKey,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  signalSent(conversationId, outcome.membership);
  return jsonNoStore({ unsent: true, messageId });
}

/**
 * Deleting a chat from the caller's own inbox. Nobody else is told: the other
 * people in it keep it exactly as it was.
 */
async function deleteChat(request: Request, input: ThreadActionInput): Promise<Response> {
  const { conversationId, handle, store, body } = input;
  const key = `msg-delete:${handle}:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, SEND_LIMIT, SEND_WINDOW_MS)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }
  if (!(body.throughMessageId === null || typeof body.throughMessageId === "string")) {
    return publicApiError("Refresh the chat and try again.", "INVALID_REQUEST", 400);
  }
  const outcome = await store.deleteConversationForViewer(conversationId, handle, body.throughMessageId);
  if (outcome === "deleted") return jsonNoStore({ deleted: true });
  if (outcome === "unavailable") {
    return publicApiError(CHAT_DELETE_FAILED_LINE, "UNAVAILABLE", 503, { retryable: true });
  }
  return publicApiError("Conversation not found.", "NOT_FOUND", 404);
}

/** The writes that add no words, by action. See the note in POST. */
const QUIET_WRITES: ReadonlyMap<
  string,
  (request: Request, input: ThreadActionInput) => Promise<Response>
> = new Map([
  ["vote", voteOnPoll],
  ["leave", leaveGroup],
  ["unsend", unsendMessage],
  ["delete", deleteChat],
]);

/**
 * The row is stored; tell every open surface. Never a reason to fail the send:
 * a nudge that could not go out leaves the poll fallback to carry it, so this
 * is handed to the platform rather than awaited before the 201. The MEMBERSHIP
 * comes from the write that just proved it, not from a second read of the
 * conversation the send had already loaded — and because it is a membership
 * rather than a pair, a group of nine is nine inbox topics with nothing here
 * changed.
 */
function signalSent(
  conversationId: string,
  membership: ConversationMembership,
  message?: import("@/lib/messages").MessageDTO,
): void {
  deferMessagesSignal(async () => {
    await Promise.allSettled([broadcastMessageSent(conversationId, [...membership.handles]), ...(message ? [notifyMessageRecipients(message)] : [])]);
  });
}

async function sendPhoto(
  request: Request,
  input: {
    conversationId: string;
    handle: string;
    messageBody: string;
    clientMessageId?: string;
    photo: File;
    store: ReturnType<typeof messagesStore>;
  },
): Promise<Response> {
  const { conversationId, handle, messageBody, photo, store, clientMessageId } = input;

  const budgetKey = `msg-photo:${handle}:${hashIp(clientIp(request))}`;
  if (
    await isLimited(budgetKey, budgetKey, PHOTO_LIMIT, PHOTO_WINDOW_MS, {
      failClosed: true,
    })
  ) {
    return publicApiError("Too many photos, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }

  // Nothing is prepared, staged or scanned before the courtesy check has said
  // this is the sender's own conversation: a stranger must not be able to spend
  // a scan on an id they guessed.
  const thread = await readThread(store, conversationId, handle);
  if (thread instanceof Response) return thread;
  if (thread === null) {
    return publicApiError("Conversation not found.", "NOT_FOUND", 404);
  }

  const messageId = crypto.randomUUID();
  const { storage, moderation } = messagePhotoRouteDeps();
  let staged: StagedMessagePhoto | null = null;
  try {
    const prepared = await prepareMessagePhoto(photo);
    staged = await stagePreparedMessagePhoto(conversationId, messageId, prepared, storage);

    const signedUrl = await signMessagePhotoObject(staged.stagingKey, storage);
    const scan = await scanUploadedImage({
      surface: "message-photo",
      signedUrl,
      adapter: moderation,
    });

    if (scan.verdict === "refused") {
      // Refused bytes never reach the serving key, so nothing was ever one
      // request away from being readable.
      await discardStagedMessagePhoto(staged, storage);
      staged = null;
      return publicApiError(MESSAGE_PHOTO_REFUSED_LINE, "PHOTO_REFUSED", 400);
    }

    const promoted = await promoteStagedMessagePhoto(staged, storage);
    staged = null;

    const sent = await store.send(conversationId, handle, messageBody, {
      kind: "photo",
      messageId,
      objectKey: promoted.objectKey,
      width: promoted.width,
      height: promoted.height,
    }, { clientMessageId });
    if (!sent) {
      return publicApiError("Conversation not found.", "NOT_FOUND", 404);
    }
    if (sent.message.id !== messageId) {
      try {
        await storage.remove([promoted.objectKey]);
      } catch (error) {
        log("warn", "message_photo.cleanup_failed", {
          conversationId,
          objectPath: promoted.objectKey,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    signalSent(conversationId, sent.membership, sent.message);
    return jsonNoStore({ message: sent.message }, { status: 201 });
  } catch (error) {
    if (staged) {
      try {
        await discardStagedMessagePhoto(staged, storage);
      } catch {
        // Swallow cleanup errors so the original failure is what is reported.
      }
    }
    if (error instanceof MessagePhotoError) return photoError(error);
    log("error", "message_photo.send_failed", {
      route: "POST /api/messages/[id]",
      error: error instanceof Error ? error.message : String(error),
    });
    return publicApiError("Storage is unavailable. Try again shortly.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
}
