import { errorMessageFrom, offlineOrMessage } from "@/lib/apiErrorMessage";
import { AuthActionSessionError } from "@/lib/authedFetch";
import { postMessage } from "@/lib/postMessage";

/** Each mate costs two writes of the twenty a minute the message routes allow. */
export const SEND_PUB_MAX_MATES = 10;

const SEND_FAILED = "Couldn’t send. Try again.";

/** What a retry must repeat: the same message id, so a mate never gets the pub twice. */
type PubSendAttempt = Readonly<{ clientMessageId: string; conversationId?: string }>;
type PubSendResult =
  | { outcome: "sent"; conversationId: string }
  /** `failed`: this try stored nothing. `unsure`: the pub left and no answer says if it arrived. */
  | { outcome: "failed" | "unsure"; error: string; stop: boolean };

async function post(address: string, body: object, signal: AbortSignal) {
  const response = await postMessage(address, body, null, signal);
  return { response, answer: await response.json().catch(() => null) as unknown };
}

function refusal({ response, answer }: Awaited<ReturnType<typeof post>>) {
  return {
    outcome: "failed" as const, error: errorMessageFrom(answer, SEND_FAILED),
    stop: response.status === 401 || response.status === 429,
  };
}

/** Opens the chat with one mate and sends the pub into it. `onLeaving` runs before the pub leaves. */
export async function sendPubToMate(
  { viewer, mate, venueId, attempt, signal, onLeaving }: {
    viewer: string; mate: string; venueId: string; attempt: PubSendAttempt; signal: AbortSignal;
    onLeaving: (conversationId: string) => void;
  },
): Promise<PubSendResult> {
  let conversationId = attempt.conversationId;
  try {
    if (!conversationId) {
      const opened = await post("/api/messages", { action: "open", handle: viewer, other: mate }, signal);
      if (!opened.response.ok) return refusal(opened);
      const id = (opened.answer as { conversationId?: unknown } | null)?.conversationId;
      if (typeof id !== "string" || !id) return { outcome: "failed", error: SEND_FAILED, stop: false };
      conversationId = id;
    }
  } catch {
    return { outcome: "failed", error: offlineOrMessage(SEND_FAILED), stop: true };
  }
  if (signal.aborted) return { outcome: "failed", error: "", stop: true };
  onLeaving(conversationId);
  return sendPubToChat({ viewer, venueId, conversationId, clientMessageId: attempt.clientMessageId, signal });
}

export async function sendPubToChat(
  { viewer, venueId, conversationId, clientMessageId, signal, caption = "" }: {
    caption?: string;
    viewer: string; venueId: string; conversationId: string; clientMessageId: string; signal: AbortSignal;
  },
): Promise<PubSendResult> {
  try {
    const sent = await post(`/api/messages/${encodeURIComponent(conversationId)}`, {
      action: "send", handle: viewer, body: caption, venueId, clientMessageId,
    }, signal);
    if (sent.response.ok) return { outcome: "sent", conversationId };
    // The server refuses before it stores. A timeout or a server fault can come after.
    const refused = sent.response.status < 500 && sent.response.status !== 408;
    return refused ? refusal(sent) : { outcome: "unsure", error: "", stop: false };
  } catch (error) {
    if (error instanceof AuthActionSessionError) return { outcome: "failed", error: error.message, stop: true };
    return { outcome: "unsure", error: offlineOrMessage(""), stop: true };
  }
}
