// Orchestrate one Night OS Ask turn: deterministic tools and optional model loop.

import { isVenueHoursQuestion, recordedDrinkComparison, refineRoutedAskQuery, routeAskDeterministically, unsupportedPriceComparison } from "@/lib/ask/router";
import { routeAsk } from "@/lib/ask/routerJudged";
import { READER_PLACE_UNKNOWN, readerAskCalls } from "@/lib/ask/readerPlace";
import { resolveLateFoodQuery } from "@/lib/ask/lateFoodQuestion";
import { menuSearch } from "./menuDiscovery";
import { answerMenuSearch } from "./menuDiscovery.server";
import { answerLateFoodQuestion } from "@/lib/ask/lateFoodAnswer.server";
import { allergyAnswer, asksNamedPubDrinks, needsUkNamedPubPrice, pickedNamesake, sharedPubNameAnswer, ukAreaPriceAnswer, ukNamedPubPriceAnswer, wholePriceAsk, withAllergyWarning } from "@/lib/ask/ukPriceAnswer.server";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { askModelConfigured, runAskModelLoop } from "@/lib/ask/modelLoop";
import type { LatLngPoint } from "@/lib/geo";
import type { ClaudeClient } from "@/lib/claudeClient.server";
import type { PalTasteFit } from "@/lib/palTasteFit";
import {
  resolveAskCityId,
  runAskTool,
  type AskToolContext,
  type AskToolResult,
} from "@/lib/ask/tools";
import type {
  AskCard,
  AskProposal,
  AskResponseBody,
  AskSource,
  AskTurn,
} from "@/lib/ask/types";
import {
  pubPalGetHomeRegisterAnswer,
  regexFenceIntent,
  resolvePubPalFenceIntent,
} from "@/lib/pubPalLlmFence";

const MAX_TURNS = 6;
const PUB_PICK_TOOLS: ReadonlySet<string> = new Set(["search_venues", "cheapest_pint_near"]);

function dedupeCards(results: AskToolResult[]): AskCard[] {
  const seenKeys = new Set<string>();
  const venueIdsFromEarlierResults = new Set<string>();
  const out: AskCard[] = [];
  for (const result of results) {
    const keptCards: AskCard[] = [];
    for (const card of result.cards) {
      if (seenKeys.has(card.key)) continue;
      if (card.venueId && venueIdsFromEarlierResults.has(card.venueId)) continue;
      seenKeys.add(card.key);
      keptCards.push(card);
    }
    out.push(...keptCards);
    for (const card of keptCards) {
      if (card.venueId) venueIdsFromEarlierResults.add(card.venueId);
    }
  }
  return out.slice(0, 8);
}

function dedupeProposals(proposals: AskProposal[]): AskProposal[] {
  const seen = new Set<string>();
  const out: AskProposal[] = [];
  for (const proposal of proposals) {
    if (seen.has(proposal.id)) continue;
    seen.add(proposal.id);
    out.push(proposal);
  }
  return out.slice(0, 6);
}

function dedupeSources(sources: AskSource[]): AskSource[] {
  const seen = new Set<string>();
  const out: AskSource[] = [];
  for (const source of sources) {
    const key = `${source.kind}:${source.label}:${source.url ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(source);
  }
  return out;
}

function mergeToolResults(results: AskToolResult[]): {
  cards: AskCard[];
  proposals: AskProposal[];
  sources: AskSource[];
  hints: string[];
  degraded: boolean;
  toolsUsed: string[];
} {
  const proposals: AskProposal[] = [];
  const sources: AskSource[] = [];
  const hintCandidates: Array<{ result: AskToolResult; hint: string }> = [];
  let degraded = false;
  const toolsUsed: string[] = [];

  for (const result of results) {
    toolsUsed.push(result.tool);
    proposals.push(...result.proposals);
    sources.push(...result.provenance);
    if (result.answerHint) hintCandidates.push({ result, hint: result.answerHint });
    if (result.degraded) degraded = true;
  }

  const totalCardCount = results.reduce((total, result) => total + result.cards.length, 0);
  const mergedCards = dedupeCards(results);
  const hints = hintCandidates
    .filter(
      ({ result }) =>
        !(
          mergedCards.length > 0 &&
          result.ok &&
          result.cards.length === 0 &&
          !result.degraded
        ),
    )
    .map(({ hint }) => hint);
  if (mergedCards.length < totalCardCount) {
    hints.push(`Showing the first ${mergedCards.length}.`);
  }

  return {
    cards: mergedCards,
    proposals: dedupeProposals(proposals),
    sources: dedupeSources(sources),
    hints,
    degraded,
    toolsUsed: [...new Set(toolsUsed)],
  };
}

function composeAnswer(
  hints: string[],
  cards: AskCard[],
  toolsUsed: string[],
): string {
  if (cards.length > 0) {
    const isPubPickAnswer =
      toolsUsed.length > 0 &&
      toolsUsed.every((tool) => PUB_PICK_TOOLS.has(tool)) &&
      cards.every((card) => Boolean(card.venueId));
    if (!isPubPickAnswer) {
      return hints.length > 0 ? hints.join(" ") : "Nothing sourced for that. Try a nearby area or a broader ask.";
    }
    const countLine = `${cards.length} ${cards.length === 1 ? "pick" : "picks"} from the listed pubs.`;
    return [countLine, ...hints].join(" ");
  }
  if (hints.length > 0) return hints.join(" ");
  return "Nothing sourced for that. Try a nearby area or a broader ask.";
}

/**
 * The request discovery runs: a short follow-up such as "in Soho" folded into
 * the person's earlier ask. Anything that reads the ask, such as "somewhere
 * new", reads this, so it sees what the search sees.
 */
export function routedAskRequest(query: string, turns: readonly AskTurn[]): string {
  const prior = turns.filter((turn) => turn.role === "user").map((turn) => turn.content);
  return refineRoutedAskQuery(query, prior.at(-1), prior);
}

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
    if (turns.length >= MAX_TURNS) break;
  }
  return turns;
}

export type RunAskInput = {
  query: string;
  cityId?: unknown;
  turns?: unknown;
  /** When true, use deterministic tools without any model routing or narration. */
  skipModel?: boolean;
  admitModel?: () => Promise<boolean>;
  fetchImpl?: typeof fetch;
  /** Injected clock for the tools that read "tonight" or "now". */
  now?: number;
  /** Model loop deadline (tests); the loop's own default otherwise. */
  modelTimeoutMs?: number;
  /** Claude client for the model loop (tests and evals); the shared one otherwise. */
  claude?: ClaudeClient;
  /** Static route tag for the trace (e.g. "api/ask"). */
  traceRoute?: string;
  /** Server-owned discovery exclusions. See AskToolContext. */
  excludeVenueIds?: ReadonlySet<string>;
  /** Server-owned taste read for pub picks. See AskToolContext. */
  tasteFit?: Promise<PalTasteFit | null>;
  /** Where the reader is, coarsened. Read only when the ask is about that. */
  near?: LatLngPoint | null;
};

/** One plain request for pubs. A second clause may need a tool the first round did not call. */
function wantsOnlyPubs(query: string): boolean {
  return !/\band\b|[,;&]|[.?!]\s+\S/i.test(query)
    && routeAskDeterministically(query).every((call) => PUB_PICK_TOOLS.has(call.name));
}

/** A fenced turn's answer: the get-home register beside sourced transport facts only. */
async function fencedAnswer(query: string, ctx: AskToolContext, sobrietyOnly: boolean): Promise<AskResponseBody> {
  const transportCalls = routeAskDeterministically(query).filter(
    (call) => call.name === "journey" || call.name === "city_status",
  );
  const merged = mergeToolResults(await Promise.all(transportCalls.map((call) =>
    runAskTool(call.name, { ...call.args, query }, ctx),
  )));
  return {
    answer: pubPalGetHomeRegisterAnswer(merged.hints.join(" "), sobrietyOnly),
    cards: merged.cards,
    proposals: merged.proposals,
    sources: merged.sources,
    status: merged.degraded ? "degraded" : "ready",
    toolsUsed: merged.toolsUsed,
  };
}

/** The listed pubs the router may name. A failed read names none. */
async function routerVenues(cityId: AskToolContext["cityId"]): Promise<Array<{ id: string; name: string; area: string }>> {
  try {
    return (await loadConciergeVenues(cityId)).map(({ id, name, area }) => ({ id, name, area }));
  } catch {
    return [];
  }
}

/** What the server alone knows about the asker. No model or browser supplies it. */
function askerContext(input: RunAskInput): Pick<AskToolContext, "excludeVenueIds" | "tasteFit"> {
  return {
    ...(input.excludeVenueIds ? { excludeVenueIds: input.excludeVenueIds } : {}),
    ...(input.tasteFit ? { tasteFit: input.tasteFit } : {}),
  };
}

function prepareAsk(input: RunAskInput) {
  const query = resolveLateFoodQuery(input.query.trim().slice(0, 500), input.turns);
  const discovery = menuSearch(query);
  const unsupported = discovery ? null : unsupportedPriceComparison(query);
  const cityId = resolveAskCityId(input.cityId);
  const turns = normaliseTurns(input.turns);
  const routedQuery = routedAskRequest(query, turns);
  const readerCalls = unsupported ? null : readerAskCalls(routedQuery);
  const readerAsk = readerCalls !== null;
  const ctx: AskToolContext = {
    cityId,
    query,
    skipModel: true,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.now !== undefined ? { now: input.now } : {}),
    ...askerContext(input),
    ...(readerAsk && input.near ? { nearReader: input.near } : {}),
  };

  const recordedDrinks = recordedDrinkComparison(query);
  const hoursQuestion = isVenueHoursQuestion(query);
  const deterministicOnly = Boolean(discovery || recordedDrinks || unsupported || hoursQuestion);
  // The records answer these alone, so the reader's position never reaches a model.
  const withoutModel = input.skipModel || readerAsk;

  return { ctx, turns, routedQuery, readerCalls, readerAsk, unsupported, hoursQuestion, discovery, deterministicOnly, withoutModel };
}

function askBody(
  toolResults: AskToolResult[],
  { hoursQuestion = false, unsupported = null }: { hoursQuestion?: boolean; unsupported?: ReturnType<typeof unsupportedPriceComparison> } = {},
): AskResponseBody {
  const merged = mergeToolResults(toolResults);
  return {
    answer: hoursQuestion && !unsupported
      ? toolResults.flatMap((result) => result.answerHint ? [result.answerHint] : []).join(" ")
      : composeAnswer(unsupported ? [unsupported.answer, ...merged.hints] : merged.hints, merged.cards, merged.toolsUsed),
    cards: merged.cards,
    proposals: merged.proposals,
    sources: merged.sources,
    status: merged.degraded ? "degraded" : "ready",
    toolsUsed: merged.toolsUsed,
  };
}

async function ukPricesFirst(ctx: AskToolContext, turns: readonly AskTurn[], said: string, unsupported: boolean): Promise<AskToolResult | null> {
  // A question with a second part ("and how do I get there") needs every tool it asks for.
  if (routeAskDeterministically(ctx.query).length > 1) return null;
  const picked = unsupported ? null : await pickedNamesake("venue_prices", ctx, turns);
  if (picked) return picked;
  const whole = turns.length ? await wholePriceAsk([...turns.filter((turn) => turn.role === "user").map((turn) => turn.content), said]) : null;
  const allergy = allergyAnswer("search_venues", whole ?? said, turns);
  if (allergy) return allergy;
  const fresh = whole ? await ukAreaPriceAnswer("cheapest_pint_near", { ...ctx, query: whole }) : null;
  if (fresh) return fresh;
  // "Guinness at The Harp" is whole on its own, whatever came before it.
  if (asksNamedPubDrinks(said)) return ukNamedPubPriceAnswer("venue_drinks", { ...ctx, query: said });
  if (asksNamedPubDrinks(ctx.query)) return ukNamedPubPriceAnswer("venue_drinks", ctx);
  return await ukAreaPriceAnswer("cheapest_pint_near", ctx) ?? (unsupported ? null : sharedPubNameAnswer("venue_prices", ctx));
}

async function withUkPubPrice(ctx: AskToolContext, results: AskToolResult[]): Promise<AskToolResult[]> {
  // The other parts keep their tools. Only the price part lists each pub of a shared name.
  const price = results.length > 1 ? results.find((row) => row.tool === "venue_prices" || row.tool === "venue_drinks") : undefined;
  const shared = price ? await sharedPubNameAnswer(price.tool, ctx) : null;
  if (shared) return results.map((row) => row === price ? shared : row);
  const others = results.filter((row) => row.tool === "journey" || row.tool === "city_status");
  const elsewhere = needsUkNamedPubPrice(ctx.query, results.filter((row) => !others.includes(row))) ? await ukNamedPubPriceAnswer("venue_prices", ctx) : null;
  return elsewhere ? [...others, elsewhere] : results;
}

/**
 * Run one Ask turn. Always returns a grounded body; never throws for soft
 * tool failures (those become degraded status + honest copy).
 */
export async function runAsk(input: RunAskInput): Promise<AskResponseBody> {
  const body = await answerAsk(input);
  return { ...body, answer: withAllergyWarning(body.answer, body.cards, input.query, normaliseTurns(input.turns)) };
}

async function answerAsk(input: RunAskInput): Promise<AskResponseBody> {
  const { ctx, turns, routedQuery, readerCalls, readerAsk, unsupported, hoursQuestion, discovery, deterministicOnly, withoutModel } = prepareAsk(input);
  const { query, cityId } = ctx;
  // The Pub Pal sobriety and get-home fence applies to every Ask answer path.
  // A fenced turn keeps only sourced transport facts and skips answer routing.
  // Deterministic answers use the regex table to avoid model providers.
  const fence = withoutModel || deterministicOnly
    ? regexFenceIntent(query, turns)
    : await resolvePubPalFenceIntent(query, turns);
  if (fence.fenced) return fencedAnswer(query, ctx, fence.sobrietyOnly);

  if (readerAsk && !input.near) {
    return { answer: READER_PLACE_UNKNOWN, cards: [], proposals: [], sources: [], status: "ready", toolsUsed: [] };
  }

  if (discovery) return answerMenuSearch(ctx, discovery);
  const lateFood = unsupported ? null : answerLateFoodQuestion(ctx, input.turns);
  const priceCtx = { ...ctx, query: routedQuery };
  const ukPrices = lateFood ? null : await ukPricesFirst(priceCtx, turns, query, unsupported !== null);
  if (ukPrices) return askBody([ukPrices]);
  let toolResults: AskToolResult[] = lateFood ? [lateFood] : deterministicOnly
    ? await Promise.all(routeAskDeterministically(query).map((call) => runAskTool(call.name, { ...call.args, query }, ctx)))
    : [];

  const wantsModel =
    !lateFood && !deterministicOnly && !withoutModel && askModelConfigured();
  const allowModel = wantsModel && (!input.admitModel || await input.admitModel());
  const skipRoutingModel = withoutModel || (wantsModel && !allowModel);

  if (allowModel) {
    const modelOutcome = await runAskModelLoop({
      query,
      turns,
      ctx,
      stopAtFirstPicks: wantsOnlyPubs(query),
      ...(input.traceRoute ? { traceRoute: input.traceRoute } : {}),
      ...(input.claude ? { claude: input.claude } : {}),
      ...(input.modelTimeoutMs !== undefined ? { timeoutMs: input.modelTimeoutMs } : {}),
    });
    if (modelOutcome && modelOutcome.toolResults.length > 0) {
      toolResults = modelOutcome.toolResults;
    }
  }

  if (toolResults.length === 0 && !unsupported) {
    // Incorporate last user refinement phrases into the routed query when the
    // current ask is short ("cheaper", "closer to the Tube").
    const venues = await routerVenues(cityId);
    const routed = skipRoutingModel
      ? { calls: readerCalls ?? routeAskDeterministically(routedQuery) }
      : await routeAsk(routedQuery, { venues });
    for (const call of routed.calls) {
      toolResults.push(
        await runAskTool(call.name, { ...call.args, query: routedQuery }, {
          ...ctx,
          query: routedQuery,
        }),
      );
    }
  }

  const priced = lateFood || unsupported ? toolResults : await withUkPubPrice(priceCtx, toolResults);
  return askBody(priced, { hoursQuestion, unsupported });
}

export {  composeAnswer };
