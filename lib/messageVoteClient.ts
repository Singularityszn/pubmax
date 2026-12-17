import { authedActionFetch, compositeActionSignal } from "@/lib/authedFetch";
import type { MessagePollView } from "@/lib/messagePoll";
import { discardBody } from "@/lib/responseBody";

// A tap survives leaving the chat. A newer tap on the same ballot supersedes it.
const pending = new Map<string, AbortController>();

export async function submitMessageVote(
  conversationId: string,
  handle: string,
  messageId: string,
  optionIndex: number,
): Promise<MessagePollView | null> {
  const key = JSON.stringify([conversationId, handle, messageId]);
  pending.get(key)?.abort();
  const request = new AbortController();
  pending.set(key, request);
  const signal = compositeActionSignal([request.signal, AbortSignal.timeout(10_000)]);
  try {
    const response = await authedActionFetch(
      `/api/messages/${encodeURIComponent(conversationId)}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        signal,
        body: JSON.stringify({ action: "vote", handle, messageId, optionIndex }),
      },
      { requiresIdentity: true },
    );
    if (!response.ok) {
      discardBody(response);
      return null;
    }
    const body = await response.json().catch(() => null) as { poll?: MessagePollView } | null;
    return signal.aborted ? null : body?.poll ?? null;
  } finally {
    if (pending.get(key) === request) pending.delete(key);
  }
}
