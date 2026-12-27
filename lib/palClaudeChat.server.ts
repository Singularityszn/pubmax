import "server-only";

import type Anthropic from "@anthropic-ai/sdk";

import { routeAskDeterministically } from "@/lib/ask/router";
import {
  CLAUDE_DEFAULT_MODEL,
  claudeApiKey,
  claudeCachedSystem,
  claudeModel,
  claudeClient,
  claudeConfigured,
  claudePromptTokens,
  type ClaudeClient,
} from "@/lib/claudeClient.server";
import { PalChatDeadlineExceeded, beforePalChatDeadline } from "@/lib/palChatDeadline";
import {
  PAL_RECALL_MEMORIES_TOOL,
  recallPalMemoriesForConversation,
} from "@/lib/palConfirmedMemories.server";
import {
  palChatLookupAnswer,
  palChatFailureRecorder,
  palUserMessageText,
  preparePalChatProviderTurn,
  type PalElevenLabsChatContext,
  type PalElevenLabsChatInput,
  type PalElevenLabsChatOutcome,
} from "@/lib/palElevenLabsChat.server";
import {
  PAL_PROPOSE_MEMORY_TOOL,
  proposePalMemoryForConversation,
} from "@/lib/palMemoryProposal.server";
import { pubPalTypedChatSystemPrompt } from "@/lib/palVoicePrompt.mjs";
import { startModelCall } from "@/lib/posthog/modelCall";
import { newPalLocalThreadId } from "@/lib/pubPalConversationId";
import {
  PUB_PAL_TOOL_DESCRIPTIONS,
  PUB_PAL_TOOL_NAMES,
  pubPalToolArgumentProperties,
} from "@/lib/pubPalToolCatalog.mjs";
import { invokePubPalAskTool } from "@/lib/pubPalToolInvoke.server";
import { readPubPalToolTurn, registerPubPalToolTurn } from "@/lib/pubPalToolTurnStore";

// Typed Pub Pal chat on the Claude API. It answers the same turn the ElevenLabs
// agent answers (lib/palElevenLabsChat.server.ts): the same owned history,
// safety fence, record answers, memories, prompt rules and tools. Only the
// model call differs. Voice stays on ElevenLabs. The client, key and cache
// markers are shared with map Ask (lib/claudeClient.server.ts).
const TRACE_ROUTE = "api/pub-pal/chat";
/** A fast, low-cost model. `PUB_PAL_CLAUDE_MODEL` overrides it without a deploy of code. */
export const PAL_CLAUDE_DEFAULT_MODEL = CLAUDE_DEFAULT_MODEL;
// Each round is one model call. Four leaves room for a memory read, two
// factual tools and the reply; the turn deadline still bounds the whole loop.
const MAX_ROUNDS = 4;
// Thinking counts toward this cap, so it leaves room above a short reply.
const MAX_TOKENS = 2_048;
// Chat replies are short and grounded in tool results. Low effort keeps them quick.
const EFFORT = "low" as const;
// A tool result goes back to the model as text. Tools cap their own rows, and
// this is the backstop.
const TOOL_RESULT_CHAR_LIMIT = 24_000;

/** Whether this deploy sends typed Pub Pal chat to Claude. */
export function palClaudeConfigured(): boolean {
  return claudeConfigured();
}

/** The one SDK call the turn makes, so a test can pass a fake. */
export type PalClaudeClient = ClaudeClient;

type PalClaudeToolRunner = (
  name: string,
  args: Record<string, unknown>,
  conversationId: string,
) => Promise<Record<string, unknown>>;

export type PalClaudeDependencies = {
  client?: PalClaudeClient;
  runTool?: PalClaudeToolRunner;
};

/** Runs a tool in this process, through the same code the ElevenLabs webhooks call. */
async function runPalTool(
  name: string,
  args: Record<string, unknown>,
  conversationId: string,
): Promise<Record<string, unknown>> {
  if (name === PAL_RECALL_MEMORIES_TOOL) return (await recallPalMemoriesForConversation(conversationId)).result;
  if (name === PAL_PROPOSE_MEMORY_TOOL) return (await proposePalMemoryForConversation(conversationId, args)).result;
  return (await invokePubPalAskTool({ toolName: name, args, conversationId })).result;
}

const PAL_TOOLS: Anthropic.Tool[] = PUB_PAL_TOOL_NAMES.map((name) => ({
  name,
  description: PUB_PAL_TOOL_DESCRIPTIONS[name] ?? "PUBMAXX grounded tool.",
  input_schema: { type: "object", properties: { ...pubPalToolArgumentProperties(name) } },
}));

/** The turn's own signal fired: the caller left or the deadline passed. */
class PalClaudeTurnAborted extends Error {}

/**
 * Starts the work only when the turn is still live, and settles with it, or
 * rejects as soon as the turn is aborted. The work's own result is always
 * consumed, so a late failure after an abort is never unhandled.
 */
function untilAborted<T>(signal: AbortSignal, start: () => Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(new PalClaudeTurnAborted());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new PalClaudeTurnAborted());
    signal.addEventListener("abort", onAbort, { once: true });
    const settle = (finish: () => void) => {
      signal.removeEventListener("abort", onAbort);
      finish();
    };
    let work: Promise<T>;
    try {
      work = start();
    } catch (error) {
      settle(() => reject(error));
      return;
    }
    work.then(
      (value) => settle(() => resolve(value)),
      (error: unknown) => settle(() => reject(error)),
    );
  });
}

function toolResultText(result: Record<string, unknown>): string {
  const text = JSON.stringify(result);
  return text.length > TOOL_RESULT_CHAR_LIMIT ? text.slice(0, TOOL_RESULT_CHAR_LIMIT) : text;
}

// Ways a person joins a second request to the first. A pub name ("Lamb and
// Flag") or a comma before a detail matches too, and that turn only keeps the
// model call it had.
const SECOND_REQUEST_RE =
  /[;,&+\n…]|\s[-–—]\s|[!?]\s*[^\s!?.]|\.\s+\S|\b(?:and|or|then|plus|also|as well|after that|before that|afterwards|on the way|followed by|along with)\b|\btoo\W*$/i;

/**
 * The person reads the turn row, never the model's reply, so a later model
 * call can only run more tools. The turn may end without it only when the ask
 * reads as one request and every tool the records router names for it has
 * answered. Any doubt keeps the call.
 */
function askIsAnswered(query: string, answered: ReadonlySet<string>): boolean {
  const routed = routeAskDeterministically(query);
  return !SECOND_REQUEST_RE.test(query) && routed.length > 0 && routed.every(({ name }) => answered.has(name));
}

function replyText(message: Anthropic.Message): string {
  return message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("")
    .trim();
}

export async function runPalClaudeChatTurn(
  input: PalElevenLabsChatInput,
  context?: PalElevenLabsChatContext,
  dependencies: PalClaudeDependencies = {},
): Promise<PalElevenLabsChatOutcome> {
  const recordFailure = palChatFailureRecorder(input);
  const apiKey = claudeApiKey();
  if (!apiKey && !dependencies.client) {
    recordFailure("UNAVAILABLE", "configuration");
    return { ok: false, code: "UNAVAILABLE" };
  }

  const prepared = await preparePalChatProviderTurn(input, context, recordFailure);
  if ("outcome" in prepared) return prepared.outcome;
  const { query, cityId, deadline, prior, memoriesRead, tasteRead } = prepared.turn;

  // Claude keeps no conversation, so each ask gets a new local thread, as each
  // ElevenLabs ask gets a new conversation. The row carries the earlier asks
  // forward, starts with no cards, proposals or hints, and belongs to this ask
  // alone: the tools read their query from it and append to it, so a
  // follow-up never shows an earlier ask's cards and two overlapping asks
  // never share a row.
  const conversationId = newPalLocalThreadId();
  let userText: string;
  let memories: Awaited<typeof memoriesRead>;
  try {
    let taste: Awaited<typeof tasteRead>;
    [, memories, taste] = await beforePalChatDeadline(deadline, () =>
      Promise.all([
        registerPubPalToolTurn(conversationId, {
          deadline,
          query,
          cityId,
          ownerId: input.ownerId,
          turns: prior.turns,
          summary: prior.summary,
        }),
        memoriesRead,
        tasteRead,
      ]),
    );
    userText = palUserMessageText(query, prior, memories, taste);
  } catch (error) {
    const code = error instanceof PalChatDeadlineExceeded ? "TIMEOUT" : "UNAVAILABLE";
    recordFailure(code, "registration");
    return { ok: false, code };
  }

  const client = dependencies.client ?? claudeClient(apiKey!);
  const runTool = dependencies.runTool ?? runPalTool;
  const model = claudeModel();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), Math.max(0, deadline - Date.now()));
  const onCallerAbort = () => abort.abort();
  if (input.signal?.aborted) abort.abort();
  input.signal?.addEventListener("abort", onCallerAbort, { once: true });

  const failed = (code: Extract<PalElevenLabsChatOutcome, { ok: false }>["code"]): PalElevenLabsChatOutcome => {
    recordFailure(code, input.signal?.aborted ? "caller_cancel" : abort.signal.aborted ? "deadline" : "model");
    return { ok: false, code };
  };

  // A store that cannot be read in time costs the cards, never the turn, as
  // on the ElevenLabs path.
  const readTurn = () => beforePalChatDeadline(deadline, () => readPubPalToolTurn(conversationId)).catch(() => null);
  const answerFrom = (turn: Awaited<ReturnType<typeof readTurn>>) =>
    palChatLookupAnswer(turn, conversationId, { ownerId: input.ownerId, deadline, memories, onTool: input.onTool });

  try {
    const messages: Anthropic.MessageParam[] = [{ role: "user", content: userText }];
    const answered = new Set<string>();
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      if (abort.signal.aborted) return failed("TIMEOUT");
      const call = startModelCall({ route: TRACE_ROUTE, model, provider: "anthropic" });
      let message: Anthropic.Message;
      try {
        const stream = client.stream(
          {
            model,
            max_tokens: MAX_TOKENS,
            // The tools and prompt are the same for every caller: the
            // marker on the prompt caches both across turns, and the
            // top-level marker lets a later round of this turn read the
            // earlier rounds from the cache too.
            system: claudeCachedSystem(pubPalTypedChatSystemPrompt()),
            tools: PAL_TOOLS,
            cache_control: { type: "ephemeral" },
            output_config: { effort: EFFORT },
            messages,
          },
          { signal: abort.signal },
        );
        message = await stream.finalMessage();
      } catch {
        call.fail();
        call.end();
        return failed(abort.signal.aborted ? "TIMEOUT" : "PROVIDER_UNAVAILABLE");
      }
      call.setUsage({
        promptTokens: claudePromptTokens(message.usage),
        completionTokens: message.usage.output_tokens,
      });
      call.end();
      const reply = replyText(message);

      const toolUses = message.content.filter(
        (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
      );
      if (message.stop_reason !== "tool_use" || toolUses.length === 0) {
        // A refusal, or a reply cut off before any text, is no answer.
        if (message.stop_reason === "refusal" || !reply) {
          return failed("PROVIDER_UNAVAILABLE");
        }
        return await answerFrom(await readTurn());
      }

      // The whole assistant turn goes back, thinking blocks included.
      messages.push({ role: "assistant", content: message.content });
      let unanswered = false;
      for (const use of toolUses) input.onTool?.(use.name);
      const results = await Promise.all(
        toolUses.map(async (use): Promise<Anthropic.ToolResultBlockParam> => {
          const args =
            use.input && typeof use.input === "object" && !Array.isArray(use.input)
              ? (use.input as Record<string, unknown>)
              : {};
          try {
            // A caller that leaves ends the turn now, not when a slow tool returns.
            const result = await untilAborted(abort.signal, () =>
              beforePalChatDeadline(deadline, () => runTool(use.name, args, conversationId)),
            );
            if (result.ok === false) unanswered = true;
            else answered.add(use.name);
            const content = toolResultText(result);
            return { type: "tool_result", tool_use_id: use.id, content };
          } catch (error) {
            if (error instanceof PalChatDeadlineExceeded || error instanceof PalClaudeTurnAborted) throw error;
            unanswered = true;
            return {
              type: "tool_result",
              tool_use_id: use.id,
              is_error: true,
              content: "That tool failed. Say it could not be checked just now.",
            };
          }
        }),
      );
      // The tools wrote the answer to the turn row, so the turn ends here
      // without a model reply that nobody reads. A tool that failed or said
      // it could not answer, an ask that may hold another request, and a
      // round that left nothing all go back to the model.
      if (!unanswered && askIsAnswered(query, answered)) {
        const turn = await readTurn();
        if (turn && (turn.cards.length > 0 || turn.hints.length > 0 || turn.proposals.length > 0)) {
          return await answerFrom(turn);
        }
      }
      // Every result goes back in one user message.
      messages.push({ role: "user", content: results });
    }
    return failed("PROVIDER_UNAVAILABLE");
  } catch (error) {
    if (error instanceof PalChatDeadlineExceeded || error instanceof PalClaudeTurnAborted) return failed("TIMEOUT");
    return failed("UNAVAILABLE");
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener("abort", onCallerAbort);
  }
}
