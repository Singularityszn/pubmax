import { withAllergyWarning } from "@/lib/ask/ukPriceAnswer.server";
import { PalChatDeadlineExceeded, assertPalChatDeadline, beforePalChatDeadline } from "@/lib/palChatDeadline";
import { openPalConversation } from "@/lib/palOpening.server";
import { palOpeningAcceptance, palOpeningFollowUp } from "@/lib/palOpening";
import { readOwnedPubPalToolTurn, registerPubPalToolTurn } from "@/lib/pubPalToolTurnStore";
import { isPubPalConversationId } from "@/lib/pubPalConversationId";
import { pubPalGetHomeRegisterAnswer, regexFenceIntent, resolvePubPalFenceIntent } from "@/lib/pubPalLlmFence";
import { authUnavailableError, publicApiError } from "@/lib/apiError";
import { askCardSources } from "@/lib/ask/types";
import { jsonNoStore } from "@/lib/apiResponses";
import { callerUserId, verifyCallerAuth } from "@/lib/authServer";
import { isVenueHoursQuestion, refineRoutedAskQuery, socialTurnKind } from "@/lib/ask/router";
import { needsReaderPlace, readerPointFrom } from "@/lib/ask/readerPlace";
import { routedAskRequest, runAsk } from "@/lib/ask/runAsk";
import { parseLateFoodQuestion, resolveLateFoodQuery } from "@/lib/ask/lateFoodQuestion";
import type { AskResponseBody, AskTurn } from "@/lib/ask/types";
import { parseConciergeIntent } from "@/lib/concierge/intent";
import { DEFAULT_GROUP_SIZE, defaultKnownAreas } from "@/lib/concierge/intentPolicy";
import { swapDraftStop } from "@/lib/ask/palDraftSwap.server";
import { resolveAskCityId } from "@/lib/ask/tools";
import { PAL_ERROR_FALLBACK } from "@/lib/palChat";
import { palDraftSwapFrom, type PalDraftSwapRequest } from "@/lib/palDraft";
import { PAL_ASK_FOR_CONSTRAINT, palSocialReply, palToolProgressLine } from "@/lib/palRecordReply";
import {
  acceptsPalChatStream,
  encodePalChatStreamEvent,
  PAL_CHAT_STREAM_TYPE,
  type PalChatStreamEvent,
} from "@/lib/palChatStream";
import {
  runPalElevenLabsChatTurn,
  palChatRecordQuery,
  preparePalElevenLabsChatTurn,
  type PalElevenLabsChatContext,
  type PalElevenLabsChatInput,
  type PalElevenLabsChatOutcome,
} from "@/lib/palElevenLabsChat.server";
import { palClaudeConfigured, runPalClaudeChatTurn } from "@/lib/palClaudeChat.server";
import { paidSpendBudgetRefusal, withPaidSpendRequest } from "@/lib/paidSpendBudget.server";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { palTasteAsk } from "@/lib/palTaste";
import { palNoveltyForAsk, palTasteFitForAsk, readPalTaste } from "@/lib/palTaste.server";
import { palVoiceConfigured } from "@/lib/pubPalVoiceConfig.server";
import { isLimited } from "@/lib/pintDrops";
import { clientIp, hashIp } from "@/lib/supabase";

export const maxDuration = 30;

const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;
const MAX_QUERY_LENGTH = 500;

function normaliseTurns(raw: unknown): AskTurn[] {
  if (!Array.isArray(raw)) return [];
  const turns: AskTurn[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const record = item as Record<string, unknown>;
    const role = record.role === "assistant" ? "assistant" : record.role === "user" ? "user" : null;
    const content = typeof record.content === "string" ? record.content.trim() : "";
    if (!role || !content) continue;
    turns.push({ role, content: content.slice(0, 800) });
    if (turns.length >= 6) break;
  }
  return turns;
}

/**
 * Typed chat goes to Claude when this deploy has an Anthropic key, else to the
 * ElevenLabs agent. Voice stays on ElevenLabs either way.
 */
function typedChatConfigured(): boolean {
  return palClaudeConfigured() || palVoiceConfigured();
}

function runTypedTurn(input: PalElevenLabsChatInput, context: PalElevenLabsChatContext): Promise<PalElevenLabsChatOutcome> {
  return palClaudeConfigured() ? runPalClaudeChatTurn(input, context) : runPalElevenLabsChatTurn(input, context);
}

function answerBody(outcome: Extract<PalElevenLabsChatOutcome, { ok: true }>) {
  return {
    answer: outcome.message,
    cards: outcome.cards,
    proposals: outcome.proposals,
    sources: askCardSources(outcome.cards),
    status: "ready",
    toolsUsed: outcome.toolsUsed,
    conversationId: outcome.conversationId,
  };
}

/**
 * The same turn as the JSON path, sent as tool progress lines and one final event. Everything that can
 * refuse the ask (rate limit, sign-in, spend ceiling) has already answered with
 * its normal JSON status before this runs, so a refusal never opens a stream.
 * Only a failure after the stream began is an `error` event.
 */
function streamTurn(input: PalElevenLabsChatInput, context: PalElevenLabsChatContext, request: Request): Response {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: PalChatStreamEvent) => {
        try {
          controller.enqueue(encoder.encode(encodePalChatStreamEvent(event)));
        } catch {
          // The reader has gone away.
        }
      };
      try {
        const outcome = await runTypedTurn({
          ...input,
          signal: abort.signal,
          onTool: (tool) => {
            send({ type: "reset" });
            send({ type: "delta", text: palToolProgressLine(tool) });
          },
        }, context);
        send(
          outcome.ok
            ? { type: "final", body: answerBody(outcome) }
            : { type: "error", error: PAL_ERROR_FALLBACK },
        );
      } catch (error) {
        console.error("pub-pal-chat.stream_error", error);
        send({ type: "error", error: PAL_ERROR_FALLBACK });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by the reader going away.
        }
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": `${PAL_CHAT_STREAM_TYPE}; charset=utf-8`,
      "Cache-Control": "no-store, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

/** The caller's id, or the answer when there is none. Only a refusal says sign in. */
async function palCaller(request: Request, refusal: string): Promise<string | Response> {
  const verification = await verifyCallerAuth(request);
  if (verification.status === "verified") return verification.identity.id;
  if (verification.status === "unavailable") return authUnavailableError();
  return publicApiError(refusal, "UNAUTHENTICATED", 401);
}

export async function GET(request: Request): Promise<Response> {
  const limiterKey = `pub-pal-chat:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, RATE_LIMIT, RATE_WINDOW_MS, { failClosed: true })) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }
  const ownerId = await palCaller(request, "Sign in to read your Pal opening.");
  if (ownerId instanceof Response) return ownerId;
  try {
    return jsonNoStore(await openPalConversation(ownerId));
  } catch {
    return publicApiError("We couldn't load your saved memories. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}

function openingResponse(opening: { answer: string; conversationId: string }): Response {
  return jsonNoStore({ ...opening, cards: [], proposals: [], sources: [], toolsUsed: [], status: "ready" });
}

function isFirstOpeningGreeting(query: string, record: Record<string, unknown>): boolean {
  return socialTurnKind(query) === "greeting" && !record.threadId && normaliseTurns(record.turns).length === 0;
}

async function openingReply(
  request: Request, record: Record<string, unknown>, query: string,
  prepared?: { ownerId: string; context: PalElevenLabsChatContext },
  onWriteStarted?: (response: Response) => void,
): Promise<Response | null> {
  const firstGreeting = isFirstOpeningGreeting(query, record);
  const threadId = typeof record.threadId === "string" && isPubPalConversationId(record.threadId) ? record.threadId : null;
  if (firstGreeting || threadId) {
    const ownerId = prepared?.ownerId ?? await callerUserId(request);
    if (ownerId) {
      try {
        if (firstGreeting) return jsonNoStore(await openPalConversation(
          ownerId, prepared?.context.deadline, (opening) => onWriteStarted?.(openingResponse(opening)),
        ));
        const prior = prepared
          ? prepared.context.prior.ownedTurn ?? null
          : threadId ? await readOwnedPubPalToolTurn(threadId, ownerId) : null;
        // The sole assistant turn and matching result hint are the pending opening.
        // Clearing its hint consumes it without adding this ask to earlier history.
        if (!threadId || !prior || prior.turns.length !== 1 || prior.turns[0]?.role !== "assistant"
          || prior.hints.length !== 1) return null;
        let answer: string | null = null;
        if (palOpeningAcceptance(query)) answer = palOpeningFollowUp(query, prior.turns[0].content);
        // A retry after an uncertain commit replays its answer without another write.
        if (prior.query) {
          return prepared && prior.query === query && answer && prior.hints[0] === answer
            ? openingResponse({ answer, conversationId: threadId }) : null;
        }
        if (prior.hints[0] !== prior.turns[0].content) return null;
        // The configured runner replaces the pending opening with the actual turn.
        // Do not consume it in a separate write before a substantive ask succeeds.
        if (prepared && !answer) return null;
        if (prepared) assertPalChatDeadline(prepared.context.deadline);
        await registerPubPalToolTurn(threadId, {
          deadline: prepared?.context.deadline,
          onWriteStarted: answer ? () => onWriteStarted?.(openingResponse({ answer, conversationId: threadId })) : undefined,
          ownerId, cityId: prior.cityId, query: answer ? query : "", turns: prior.turns,
          cards: [], proposals: [], hints: answer ? [answer] : [], toolsUsed: [],
        });
        if (answer) {
          return openingResponse({ answer, conversationId: threadId });
        }
      } catch {
        return publicApiError("We couldn't load your saved conversation. Try again.", "UNAVAILABLE", 503, { retryable: true });
      }
    }
  }
  return null;
}

function keylessSocialReply(query: string, turns: AskTurn[]): Response | null {
  const answer = palSocialReply(query, turns);
  if (!answer) return null;
  return jsonNoStore({
    answer,
    cards: [],
    proposals: [],
    sources: [],
    status: "ready",
    toolsUsed: [],
  });
}

function isVenueDiscoveryAnswer(query: string, turns: AskTurn[], answer: Pick<AskResponseBody, "toolsUsed">): boolean {
  return !isVenueHoursQuestion(query)
    && !parseLateFoodQuestion(resolveLateFoodQuery(query, turns), Date.now(), turns)
    && answer.toolsUsed.length === 1 && answer.toolsUsed[0] === "search_venues";
}

// A model is optional. Keyless deploys still answer from the same grounded
// tools as /api/ask, and they never call Anthropic or ElevenLabs.
async function keylessTurn(
  request: Request,
  record: Record<string, unknown>,
  query: string,
  turns: AskTurn[],
): Promise<Response> {
  try {
    const social = keylessSocialReply(query, turns);
    if (social) return social;
    const routed = routedAskRequest(query, turns);
    let caller: Promise<string | null> | undefined;
    const owner = () => (caller ??= callerUserId(request));
    const tasteFit = palTasteFitForAsk(routed, owner);
    const novelty = await palNoveltyForAsk(routed, owner);
    const answer = await runAsk({
      query,
      cityId: record.cityId,
      turns,
      near: readerPointFrom(record.near),
      skipModel: true,
      traceRoute: "api/pub-pal/chat",
      excludeVenueIds: novelty.excludeVenueIds,
      tasteFit,
    });
    // Discovery ranks on area, mood, budget and group size. Without one,
    // it lists arbitrary pubs, so ask for a constraint. Preserve named-hours
    // and accepted late-food results before this fallback, including
    // clarification, refusals and read failures.
    if (answer.cards.length > 0 && !needsReaderPlace(routedAskRequest(query, turns)) && isVenueDiscoveryAnswer(query, turns, answer)) {
      const priorUser = [...turns].reverse().find((turn) => turn.role === "user");
      const intent = parseConciergeIntent(
        refineRoutedAskQuery(query, priorUser?.content, turns.filter((turn) => turn.role === "user").map((turn) => turn.content)),
      );
      if (
        intent.mood.length === 0 &&
        !intent.area &&
        intent.maxPintPrice === undefined &&
        intent.groupSize === DEFAULT_GROUP_SIZE
      ) {
        // A signed-in person who has logged their nights gets a pick off
        // their own patch and habits instead of a question.
        const ownerId = await owner();
        const tasteAsk = ownerId
          ? palTasteAsk(await readPalTaste(ownerId), defaultKnownAreas())
          : null;
        if (tasteAsk) {
          const picked = await runAsk({
            query: tasteAsk.query,
            cityId: record.cityId,
            skipModel: true,
            traceRoute: "api/pub-pal/chat",
            excludeVenueIds: novelty.excludeVenueIds,
            tasteFit,
          });
          if (picked.cards.length > 0) {
            return jsonNoStore(novelty.tell({ ...picked, answer: withAllergyWarning(`${tasteAsk.because} ${picked.answer}`, picked.cards, query, turns) }));
          }
        }
        return jsonNoStore({
          answer: PAL_ASK_FOR_CONSTRAINT,
          cards: [],
          proposals: [],
          sources: [],
          status: "ready",
          toolsUsed: [],
        });
      }
    }
    return jsonNoStore(novelty.tell(answer));
  } catch (error) {
    console.error("pub-pal-chat.unexpected_error", error);
    return publicApiError(PAL_ERROR_FALLBACK, "UNAVAILABLE", 503, { retryable: true });
  }
}

/** One stop of a draft swapped from the listed pubs, after the safety fence. No model picks it and nothing is written. */
async function swapTurn(swap: PalDraftSwapRequest, { query, cityId, near }: Pick<PalElevenLabsChatInput, "query" | "cityId" | "near">): Promise<Response> {
  try {
    const swapped = await swapDraftStop(swap, { cityId: resolveAskCityId(cityId), query, skipModel: true, ...(near ? { nearReader: near } : {}) });
    return jsonNoStore({ ...swapped, cards: [], sources: [], status: "ready", toolsUsed: ["propose_plan"] });
  } catch (error) {
    console.error("pub-pal-chat.swap_error", error);
    return publicApiError(PAL_ERROR_FALLBACK, "UNAVAILABLE", 503, { retryable: true });
  }
}

export function POST(request: Request): Promise<Response> {
  return withPaidSpendRequest(request, () => handlePost(request));
}

async function handlePost(request: Request): Promise<Response> {
  const limiterKey = `pub-pal-chat:${hashIp(clientIp(request))}`;
  // The limiter answers before anything else is asked: the token check is a
  // GoTrue round trip, and a refused request must not reach the auth backend.
  if (
    await isLimited(limiterKey, limiterKey, RATE_LIMIT, RATE_WINDOW_MS, {
      failClosed: true,
    })
  ) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  let body: unknown;
  try {
    body = await boundedJson(request);
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed JSON.", "MALFORMED_REQUEST", 400);
  }

  const record =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};

  const query =
    typeof record.query === "string" ? record.query.trim().slice(0, MAX_QUERY_LENGTH) : "";
  if (!query) {
    return publicApiError("Ask a question.", "QUERY_REQUIRED", 400);
  }

  const swap = palDraftSwapFrom(record.swap);
  if (swap === null) return publicApiError("That draft can't be changed. Ask me for a new one.", "MALFORMED_REQUEST", 400);

  const configured = typedChatConfigured();
  const caller = configured ? await palCaller(request, "Sign in to ask Pub Pal.") : null;
  if (caller instanceof Response) return caller;
  const ownerId = caller;
  const turns = normaliseTurns(record.turns);
  const near = readerPointFrom(record.near);
  const turn: PalElevenLabsChatInput = {
    query,
    cityId: record.cityId,
    threadId: record.threadId,
    fenceTurns: turns.filter((item) => item.role === "user"),
    ownerId: ownerId!,
    ...(near ? { near } : {}),
  };
  // Current and browser safety requests must still answer when stored history is unavailable.
  let fence = configured ? regexFenceIntent(query, turns) : await resolvePubPalFenceIntent(query, turns);
  let context: PalElevenLabsChatContext | undefined;
  if (configured && !fence.fenced) {
    try {
      context = await preparePalElevenLabsChatTurn(turn);
      fence = context.fence;
    } catch {
      return publicApiError(PAL_ERROR_FALLBACK, "UNAVAILABLE", 503, { retryable: true });
    }
  }
  if (fence.fenced) {
    return jsonNoStore({
      answer: pubPalGetHomeRegisterAnswer("", fence.sobrietyOnly),
      cards: [], proposals: [], sources: [], toolsUsed: [], status: "ready", conversationId: "",
    });
  }
  if (swap) return swapTurn(swap, turn);

  let committingOpening: Response | undefined;
  try {
    const readOpening = () => openingReply(request, record, query, context ? { context, ownerId: ownerId! } : undefined,
      (response) => { committingOpening = response; });
    const opening = context ? await beforePalChatDeadline(context.deadline, readOpening) : await readOpening();
    if (opening) return opening;
  } catch (error) {
    // Persistence can finish after the request budget. The owned opening is
    // already a useful answer, so an in-flight commit must not become a 503.
    if (error instanceof PalChatDeadlineExceeded && committingOpening) return committingOpening;
    return publicApiError(PAL_ERROR_FALLBACK, "UNAVAILABLE", 503, { retryable: true });
  }

  if (!configured) return keylessTurn(request, record, query, turns);

  try {
    return await configuredTurn(turn, context!, request);
  } catch {
    return publicApiError(PAL_ERROR_FALLBACK, "UNAVAILABLE", 503, { retryable: true });
  }
}

async function configuredTurn(turn: PalElevenLabsChatInput, context: PalElevenLabsChatContext, request: Request): Promise<Response> {
  // The spend ceiling applies only when a provider turn is needed. The
  // address limiter, owner check and safety fence still cover local records.
  if (palChatRecordQuery(turn.query, context.prior.turns) === null) {
    const budgetRefusal = await beforePalChatDeadline(context.deadline, () => paidSpendBudgetRefusal("pub-pal-chat", request));
    if (budgetRefusal) return budgetRefusal;
  }

  if (acceptsPalChatStream(request.headers.get("accept"))) return streamTurn(turn, context, request);

  const outcome = await runTypedTurn(turn, context);

  if (!outcome.ok) {
    return publicApiError(PAL_ERROR_FALLBACK, "UNAVAILABLE", 503, { retryable: true });
  }

  return jsonNoStore(answerBody(outcome));
}
