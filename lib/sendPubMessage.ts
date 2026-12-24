import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { newMessageClientId } from "@/lib/messageComposer";
import { postMessage } from "@/lib/postMessage";

/** Each mate costs two writes of the twenty a minute the message routes allow. */
export const SEND_PUB_MAX_MATES = 10;

const SEND_FAILED = "Couldn’t send. Try again.";

/** What a retry must repeat: the same message id, so a mate never gets the pub twice. */
export type PubSendAttempt = { clientMessageId: string; conversationId?: string };
export type PubSendResult = { ok: true; conversationId: string } | { ok: false; error: string; stop: boolean };

export function newPubSendAttempt(): PubSendAttempt {
  return { clientMessageId: newMessageClientId() };
}

async function post(address: string, body: object, signal: AbortSignal) {
  const response = await postMessage(address, body, null, signal);
  const answer: unknown = await response.json().catch(() => null);
  return response.ok
    ? { ok: true as const, answer }
    : {
      ok: false as const, error: errorMessageFrom(answer, SEND_FAILED),
      stop: response.status === 401 || response.status === 429,
    };
}

/** Opens the chat with one mate and sends the pub into it. The attempt keeps what already worked. */
export async function sendPubToMate(
  viewer: string, mate: string, venueId: string, attempt: PubSendAttempt, signal: AbortSignal,
): Promise<PubSendResult> {
  try {
    if (!attempt.conversationId) {
      const opened = await post("/api/messages", { action: "open", handle: viewer, other: mate }, signal);
      if (!opened.ok) return opened;
      const id = (opened.answer as { conversationId?: unknown } | null)?.conversationId;
      if (typeof id !== "string" || !id) return { ok: false, error: SEND_FAILED, stop: false };
      attempt.conversationId = id;
    }
    const sent = await post(`/api/messages/${encodeURIComponent(attempt.conversationId)}`, {
      action: "send", handle: viewer, body: "", venueId, clientMessageId: attempt.clientMessageId,
    }, signal);
    return sent.ok ? { ok: true, conversationId: attempt.conversationId } : sent;
  } catch {
    return { ok: false, error: offlineOrMessage(SEND_FAILED), stop: true };
  }
}
