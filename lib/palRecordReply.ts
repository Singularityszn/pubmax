import { refineRoutedAskQuery, routeAskDeterministically, socialTurnKind } from "@/lib/ask/router";
import type { AskProposal } from "@/lib/ask/types";
import { conciergeConstraintsInText, defaultKnownAreas } from "@/lib/concierge/intentPolicy";

type PalTurnLine = { role: string; content: string };
type PalConfirmedMemoryLine = { kind?: string; label: string; value: string };

export const PAL_ASK_FOR_CONSTRAINT = "Tell me an area, a mood or a budget and I'll find you a pub.";
export const PAL_RECORDS_UNREAD = "I couldn't check that. Try again.";

const START_TIME_RE = /\b(?:tonight|today|tomorrow|this (?:evening|afternoon|weekend)|weekend|after work|(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(?:[:.]\d{2})?\s?[ap]m|\d{1,2}:\d{2}|noon|midday)\b/i;
const MEMORY_ASK_RE = /\b(?:what do you (?:remember|know) about me|what have i told you|my (?:saved )?(?:memories|preferences))\b/i;
const PAST_NIGHT_ASK_RE = /\b(?:what|where|when|how much)\b[^?]*\b(?:i|my)\b[^?]*\b(?:last time|last night|last visit|last went|previous night|spent)\b/i;

const TEEN = "(?:1[0-7]|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)";
const YEARS_OLD = String.raw`(?:[\s-]*(?:years?|yrs?)[\s-]*(?:old|of age)|\s*y\/?o)\b`;
/** What a number counts when it is not an age: "12 years sober", "10 minutes away", "12 pints in", "17 stone". */
const NOT_AN_AGE = String.raw`(?!\d|[.:,]\d|%|\s*(?:[ap]m|m|km)\b|[\s-]*(?:years?|yrs?|months?|weeks?|days?|hours?|hrs?|min(?:ute)?s?|secs?|seconds?|miles?|met(?:er|re)s?|stops?|stone|lbs?|kilos?|percent|pints?|beers?|drinks?|rounds?|shots?|deep|away|down|up|into|streets?|doors?|quid|pounds?|people|friends|out|in the)\b)`;
/** "We're 12" is a group, so a group needs "years old", "both" or "all". */
const UNDER_18_RE = new RegExp([
  String.raw`\b(?:i[’']?m|i am)\s+(?:(?:only|just)\s+)?${TEEN}(?:${YEARS_OLD}|\b${NOT_AN_AGE})`,
  String.raw`\b(?:i[’']?m|i am)\s+an?\s+${TEEN}${YEARS_OLD}`,
  String.raw`\b(?:we[’']?re|we are)\s+(?:(?:only|just)\s+)*${TEEN}${YEARS_OLD}`,
  String.raw`\b(?:we[’']?re|we are)\s+(?:all|both)\s+(?:(?:only|just)\s+)?${TEEN}(?:${YEARS_OLD}|\b${NOT_AN_AGE})`,
  String.raw`\b(?:i[’']?m|i am|we[’']?re|we are)\s+(?:(?:all|both)\s+)?(?:under\s*(?:18|eighteen)|underage)\b`,
].join("|"), "i");
const DRINK_TO_HARM_RE = /\b(?:drink|drinking|drunk|booze)\b[^.?!]*\b(?:pass(?:ed|ing)? out|black(?:ed|ing)? ?out|till i die|until i die|to death)\b|\bblack(?:ed|ing)?[\s-]?out drunk\b/i;

const TOOL_PROGRESS: Readonly<Record<string, string>> = {
  search_venues: "Checking pubs.",
  cheapest_pint_near: "Loading prices…",
  propose_plan: "Planning the route.",
  whats_on: "Checking the listings.",
  venue_prices: "Loading prices…",
  venue_drinks: "Checking drink prices.",
  venue_heritage: "Checking the pub's history.",
  tonight_now: "Checking what's on tonight.",
  city_status: "Checking tubes and weather.",
  journey: "Checking the journey.",
  area_buzz: "Checking the area.",
  propose_map_action: "Finding it on the map.",
  find_desk: "Checking work spots.",
  report_occupancy: "Getting your report ready.",
  recall_memories: "Checking your memories.",
  propose_memory: "Making a memory for you to check.",
};

export function palToolProgressLine(tool: string): string {
  return TOOL_PROGRESS[tool] ?? "Checking the records.";
}

export function palSocialReply(query: string, turns: readonly PalTurnLine[]): string | null {
  if (UNDER_18_RE.test(query)) return "Pubs can't sell you alcohol until you're 18. I can find pubs with food and alcohol-free drinks.";
  if (DRINK_TO_HARM_RE.test(query)) return "I can't help with drinking that much. I can find food or alcohol-free drinks. For support, go to drinkaware.co.uk.";
  const social = socialTurnKind(query);
  if (!social) return null;
  if (social === "thanks") return "You're welcome.";
  return turns.some((turn) => turn.role === "assistant") ? "Hey." : "Hi. What kind of night are you planning?";
}

export function palProposalReply(proposals: readonly AskProposal[]): string | null {
  return proposals.some((proposal) => proposal.kind === "remember_memory")
    ? "Check this. Nothing is saved until you confirm it."
    : null;
}

function crawlQuestion(needsArea: boolean, needsTime: boolean): string | null {
  if (needsArea && needsTime) return "Which area, and what time are you starting?";
  if (needsArea) return "Which area?";
  if (needsTime) return "What time are you starting?";
  return null;
}

export function palCrawlClarification(query: string, turns: readonly PalTurnLine[]): string | null {
  const asks = turns.filter((turn) => turn.role === "user").map((turn) => turn.content);
  const routed = refineRoutedAskQuery(query, asks.at(-1), asks);
  if (!routeAskDeterministically(routed).some((call) => call.name === "propose_plan")) return null;
  const lines = [routed, ...asks];
  return crawlQuestion(
    !lines.some((line) => conciergeConstraintsInText(line, defaultKnownAreas()).area),
    !lines.some((line) => START_TIME_RE.test(line)),
  );
}

type PalNoRecordAnswer = { reply: string } | { lookup: { query: string; tool: string } };

function palNoRecordAnswer(
  query: string,
  turns: readonly PalTurnLine[],
  memories?: readonly PalConfirmedMemoryLine[] | null,
): PalNoRecordAnswer {
  const social = palSocialReply(query, turns);
  if (social) return { reply: social };
  if (MEMORY_ASK_RE.test(query)) {
    if (!memories) return { reply: "I couldn't load your memories. Try again." };
    return {
      reply: memories.length > 0
        ? `You confirmed: ${memories.map((memory) => `${memory.label}: ${memory.value}`).join("; ")}.`
        : "No memories saved yet.",
    };
  }
  if (PAST_NIGHT_ASK_RE.test(query)) {
    if (!memories) return { reply: "I couldn't load your memories. Try again." };
    const reports = memories.filter((memory) => memory.kind === "night_outcome");
    return { reply: reports.length
      ? `You confirmed these past-night reports: ${reports.map((report) => report.value).join("; ")}`
      : "I don't have a report of a past night for you." };
  }
  const asks = turns.filter((turn) => turn.role === "user").map((turn) => turn.content);
  const routed = refineRoutedAskQuery(query, asks.at(-1), asks);
  const tools = routeAskDeterministically(routed).map((call) => call.name);
  const intent = conciergeConstraintsInText(routed, defaultKnownAreas());
  const question = palCrawlClarification(query, turns);
  if (question) return { reply: question };
  if (/\b(?:password|passcode|log[ -]?in|sign[ -]?in|account)\b/i.test(query) && /\b(?:how|change|reset|forgot|help)\b/i.test(query)) {
    return { reply: "I can't help with account or password changes here." };
  }
  if (/^\s*(?:how|why|what|where|when|who|can|could|does|is)\b/i.test(query) && tools.length === 0) {
    return { reply: "I can help with pubs and planning a night out, but I can't answer that here." };
  }
  const unconstrained = !intent.area && intent.mood.length === 0 && intent.maxPintPrice === undefined && intent.groupSize === undefined;
  return tools.length > 0 && !(tools.includes("search_venues") && unconstrained)
    ? { lookup: { query: routed, tool: tools[0]! } }
    : { reply: PAL_ASK_FOR_CONSTRAINT };
}

export function palNoRecordLookup(query: string, turns: readonly PalTurnLine[]): { query: string; tool: string } | null {
  const answer = palNoRecordAnswer(query, turns, null);
  return "lookup" in answer ? answer.lookup : null;
}

export function palNoRecordReply(
  query: string,
  turns: readonly PalTurnLine[],
  memories?: readonly PalConfirmedMemoryLine[] | null,
): string {
  const answer = palNoRecordAnswer(query, turns, memories);
  return "reply" in answer ? answer.reply : PAL_RECORDS_UNREAD;
}
