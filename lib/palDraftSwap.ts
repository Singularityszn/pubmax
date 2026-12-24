// One swap of a draft stop, from the browser to `/api/pub-pal/chat`. A refusal
// or a failure never carries a draft, so the one on screen stays.

import { readerPointForAsk } from "@/lib/ask/readerPlaceRequest";
import type { AskDraftProposal } from "@/lib/ask/types";
import { authedActionFetch } from "@/lib/authedFetch";
import { PAL_CHAT_TIMEOUT_MS, palChatHttpError, palChatResultFromBody } from "@/lib/palChatClient";
import { isPalDraft, MAX_DRAFT_SHOWN, swapPalDraft } from "@/lib/palDraft";
import { PAL_SESSION_RECENT_TURNS } from "@/lib/palSessionTurns";

const SWAP_FAILED = "Couldn't swap that stop. Your draft is the same. Try again.";

export type PalDraftSwapResult =
  | { status: "swapped"; draft: AskDraftProposal; message: string }
  /** The server answered and nothing changed. */
  | { status: "kept"; message: string }
  | { status: "failed"; message: string; needsSignIn?: boolean };

/** What the reader has asked in this chat, for the server's safety fence. An ask still waiting for its answer counts. */
export type PalDraftConversation = { asks: readonly string[]; threadId: string };

/** Null when the caller gave up on it (`signal`). */
export async function requestPalDraftSwap(
  draft: AskDraftProposal,
  stopIndex: number,
  cityId: string,
  { asks, threadId }: PalDraftConversation,
  signal: AbortSignal,
): Promise<PalDraftSwapResult | null> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, PAL_CHAT_TIMEOUT_MS);
  signal.addEventListener("abort", stop, { once: true });
  try {
    // The position is read again, never kept in the draft.
    const near = await readerPointForAsk(draft.query, []);
    if (signal.aborted) return null;
    const response = await authedActionFetch("/api/pub-pal/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        query: draft.query,
        cityId,
        turns: asks.slice(-PAL_SESSION_RECENT_TURNS).map((content) => ({ role: "user", content })),
        ...(threadId ? { threadId } : {}),
        ...(near ? { near } : {}),
        swap: { stopIds: draft.stopIds, stopIndex, avoidIds: (draft.shownIds ?? []).slice(-MAX_DRAFT_SHOWN) },
      }),
      signal: controller.signal,
    }, { requiresIdentity: true });
    const body: unknown = await response.json();
    if (signal.aborted) return null;
    if (!response.ok) {
      const { message, needsSignIn } = palChatHttpError(response, body);
      return { status: "failed", message, needsSignIn };
    }
    const result = palChatResultFromBody(body);
    if (result.status === "error") return { status: "failed", message: result.message };
    const next = "proposals" in result ? result.proposals.find(isPalDraft) : undefined;
    if (!next) return { status: "kept", message: result.message };
    const swapped = swapPalDraft(draft, next, stopIndex);
    return swapped
      ? { status: "swapped", draft: swapped, message: result.message }
      : { status: "failed", message: SWAP_FAILED };
  } catch {
    return signal.aborted ? null : { status: "failed", message: SWAP_FAILED };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}
