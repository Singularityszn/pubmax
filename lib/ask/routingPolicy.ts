// Shared deterministic routing rules for server tool selection and client map priority.

import {
  askRequestClauses,
  COFFEE_RE,
  FIND_DESK_RE,
  GENERIC_MAP_COMMAND_RE,
  ITEM_PRICE_RE,
  navigationIsRefused,
  NON_PINT_DRINK_RE,
  semanticAskRequest,
  stripTrailingPunctuation,
  stripTrailingQualifiers,
  TRANSIT_INTERROGATIVE_PREFIX,
} from "@/lib/ask/requestPolicy";

import { namedPintSearch } from "./pintDiscovery";
import { withoutNearReader } from "./nearReader";
import { detectWhatsOnIntent } from "@/lib/concierge/whatsOn";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import type { AskToolName } from "@/lib/ask/types";
import type { DrinkCategory } from "@/lib/drinks";
import { isKnownAskPlacePhrase } from "@/lib/ask/placePhrases";
import { palAsksForCurrentMap, palAsksForVenueDiscovery, palMapAskTarget } from "@/lib/palMapAsk";
import { conciergeConstraintsInText, defaultKnownAreas, deterministicAreaInText } from "@/lib/concierge/intentPolicy";

export type RoutedToolCall = {
  name: AskToolName;
  args: Record<string, unknown>;
};

export function isVenueHoursQuestion(query: string): boolean {
  query = semanticAskRequest(query, false);
  const subjectQuery = stripTrailingPunctuation(query).replace(
    /\b(?:a|an|the)\s+(?:(?!(?:pub|bar|venue|place)\b)[^\s,.!?;]+\s+)*(?:pub|bar|venue|place)\s+(?:called|named)\s+/gi, "",
  );
  return /\b(?:opening|closing)\s+(?:hours|times)\b/i.test(query)
    && !PLAN_RE.test(query) && !isVenueDiscoveryAsk(subjectQuery)
    && requestedVenueCount(subjectQuery) === null
    && !/(?:^|\b(?:find|show|recommend|suggest)(?:\s+me)?\s+|\b(?:opening|closing)\s+(?:hours|times)\s+(?:of|at|for)\s+)(?:a|an|any|some)\s+(?:[^\s,.!?;]+\s+)*?(?:pub|bar|venue|place)\b/i.test(subjectQuery);
}

const CITY_STATUS_RE =
  /\b(tube|transit|delay|delays|weather|city status|how'?s london|right now in london)\b/i;
const TRANSIT_INTERROGATIVE_RE = new RegExp(`^${TRANSIT_INTERROGATIVE_PREFIX}`, "i");
const JOURNEY_RE =
  /\b(how (do|can) i get|journey|get (me )?to|(?:directions|route)(?=\s+(?:to|from)\b))\b/i;
const HERITAGE_RE =
  /\b(heritage|history|histor(?:y|ic)|listed building|when was|who built|story of|tell me about)\b/i;
// "A quiet pint" asks for a pub, not for the price at a pub called Quiet.
const VENUE_DISCOVERY_RE = /\b(?:somewhere|anywhere|a place|a (?:date[- ]night )?pub|(?:quiet|cosy|cozy|lively|outdoor|riverside) (?:pints?|beers?|drinks?))\b/i;
const PRICE_RE =
  /\b(prices?|pint|how much|£|gbp|costs?)\b/i;
const PLAN_RE =
  /\b(plan|crawl|three[- ]stop|3[- ]stop|sort (me )?a night|route for)\b/i;
/** Company for the night: "3 pubs with my mates" is a crawl to draft, not a list to browse. */
const WITH_COMPANY_RE = /\bwith\s+(?:(?:my|some|the|our|a few|\d+|two|three|four|five|six)\s+)*(?:mates?|friends?|crew|lads|girls|gang)\b/i;
const AREA_BUZZ_RE =
  /\b(buzz|what'?s (it )?like in|things to do in|average pint in)\b/i;
const OPEN_MAP_RE =
  /\b(open|show|fly to|take me to)\b/i;
// Pub Pal V0.1 wave (R-015). Each intent is narrower than the generic price or
// venue ask above it, so each is tested before the ones it would otherwise
// fall into.
// "dearest" and "best value" are deliberately absent: this tool ranks
// cheapest-first and its headline says so, so a dearest ask belongs to the
// price tools below rather than being answered backwards.
const CHEAPEST_NEAR_RE = /\b(cheapest|cheap(?:est)? pint)\b/i;
// A cheapest ask is about an AREA or about what is AROUND a pub. "at The Lamb"
// names one pub as the subject, which is the price tool's question, so the
// cheapest branch only claims an ask that carries one of these.
const NEAR_ANCHOR_RE = /\b(near|nearby|nearest|around|round|close to|closest to)\b/i;
// Every alternative names the LISTINGS question. A bare "right now" is a time
// qualifier a drinker hangs on any ask, so it is not one of them.
const TONIGHT_NOW_RE =
  /\b(on right now|on now|happening now|what'?s on now|busy right now|how busy)\b/i;
const VENUE_DRINKS_RE =
  /\b(what do they (?:pour|serve)|drinks? list|drink prices?|what'?s on tap|price of a (?:wine|cocktail|spirit))\b/i;
const PRICE_COMPARISON_RE = /\b(cheapest|cheap|best value|lowest price|most affordable)\b/i;
const WHERE_PRICE_QUESTION_RE = /^where(?:['’]s|\s+(?:is|are)|\s+(?:can|could|do)\s+(?:I|we)\s+(?:find|get|buy|grab))\s+/i;
export const FOOD_RE = /\b(food|eat|eating|meals?|lunch|dinner|supper|breakfast|snacks?|burgers?|pizzas?|sandwich(?:es)?|restaurants?|kebabs?|cafes?|kitchens?)\b/i;
const RECORDED_DRINK_COMPARISON_SUBJECT_RE = new RegExp(`^(?:(?:listed|recorded|decent|good|local)\\s+)*${NON_PINT_DRINK_RE.source}$`, "i");
const PINT_COMPARISON_SUBJECT_RE = /^(?:(?:listed|recorded|decent|good|good[- ]value|local|nearby)\s+)*(?:pints?|beer)(?:\s+(?:and|with)\s+food)?$/i;
const VENUE_COMPARISON_MODIFIERS = "(?:quiet(?:-ish)?|calm|low-key|lively|buzzing|cosy|cozy|snug|fireside|garden|outdoor|riverside|waterside|sports|romantic|historic)";
const IMPLICIT_PUB_COMPARISON_SUBJECT_RE = new RegExp(`^(?:and\\s+)?(?:${VENUE_COMPARISON_MODIFIERS}(?:\\s+(?:and\\s+)?${VENUE_COMPARISON_MODIFIERS})*)?$`, "i");
const PUB_DISCOVERY_CONSTRAINT_RE = new RegExp(`\\b${VENUE_COMPARISON_MODIFIERS}\\b`, "i");
const PUB_COMPARISON_SUBJECT_RE = new RegExp(`^(?:(?:listed|recorded|local|nearby|${VENUE_COMPARISON_MODIFIERS})\\s+)*pubs?(?:\\s+(?:with|serving|that serves?)\\s+(?:food|(?:a\\s+)?(?:beer\\s+)?garden|(?:live\\s+)?sports))?$`, "i");
const PUB_LISTED_PINT_SUBJECT_RE = new RegExp(`^(?:(?:one|two|three|four|five|six|[1-6])\\s+)?(?:${VENUE_COMPARISON_MODIFIERS}\\s+)*pubs?\\s+with\\s+(?:(?:listed|recorded)\\s+)?pints?$`, "i");
// A count says how many stops or pubs, never which item is priced.
const ASK_COUNT = "(?:10|[1-9]|one|two|three|four|five|six|seven|eight|nine|ten)";
const STOP_COUNT_RE = new RegExp(`(?:^|\\s+)(?:with\\s+)?${ASK_COUNT}[- ]?stops?\\b`, "gi");
const PLAN_COMPARISON_SUBJECT = `(?:${ASK_COUNT}[- ]stop\\s+)?(?:${VENUE_COMPARISON_MODIFIERS}\\s+)*(?:pub\\s+)?(?:crawl|night|route)`;
const PLAN_COMPARISON_SUBJECT_RE = new RegExp(`^${PLAN_COMPARISON_SUBJECT}$`, "i");
const PLAN_COMPARISON_TAIL_RE = new RegExp(`\\s+(?:and|with)\\s+(?:a\\s+)?${PLAN_COMPARISON_SUBJECT}$`, "i");
const RECORDED_PRICE_CATEGORIES: ReadonlyArray<readonly [RegExp, DrinkCategory]> = [
  [/^wine$/i, "wine"],
  [/^cocktails?$/i, "cocktail"],
  [/^coffee$/i, "coffee"],
  [/^whisk(?:y|ey)$/i, "whisky"],
  [/^gin$/i, "gin"],
  [/^rum$/i, "rum"],
  [/^vodka$/i, "vodka"],
  [/^shots?$/i, "shot"],
  [/^soft drinks?$/i, "soft-drink"],
  [/^(?:alcohol[- ]free|non[- ]alcoholic)$/i, "alcohol-free"],
];

export type UnsupportedPriceComparison = {
  code: "UNSUPPORTED_FOOD_PRICE_COMPARISON" | "UNSUPPORTED_DRINK_PRICE_COMPARISON" | "UNSUPPORTED_PRICE_COMPARISON";
  answer: string;
};

type AskPriceIntent =
  | { kind: "none" | "plan" | "drink-venues" }
  | { kind: "menu"; venueName: string }
  | { kind: "pub-price"; venueName: string | null }
  | { kind: "pint"; venueName: string | null; foodAvailability: boolean }
  | { kind: "recorded-drinks"; venueName: string; category?: DrinkCategory }
  | { kind: "unsupported"; coverage: UnsupportedPriceComparison };

function namedDrinkVenue(query: string): string | null {
  const match = stripTrailingQualifiers(stripTrailingPunctuation(query))
    .replace(/\s+costs?$/i, "")
    .match(/\bat\s+([A-Za-z][A-Za-z\s&,'’-]{1,100})$/i);
  if (!match?.[1] || PRICE_COMPARISON_RE.test(match[1]) || ITEM_PRICE_RE.test(match[1])) return null;
  return stripTrailingQualifiers(match[1])
    .split(/\s+(?:with|for)\s+/i)[0]!
    .replace(/\s+(?:near|close to|by)\s+(?:the\s+)?(?:tube|(?:[A-Za-z&'’-]+\s+)*station)$/i, "")
    .trim() || null;
}

function isCityStatusRequest(query: string): boolean {
  return CITY_STATUS_RE.test(query) && (TRANSIT_INTERROGATIVE_RE.test(query.trim()) || /^(?:any\s+)?(?:tube|transit|delays?|weather|city status)\b|^how(?:'s| is| are)\s+(?:the\s+)?(?:tube|transit|weather|london)\b|^(?:what|check|tell me)\b.*\b(?:delays?|weather|city status)\b|^right now in london\b/i.test(query.trim()));
}

export function resolveAskJourney(query: string): { from?: string; to: string } | null {
  query = semanticAskRequest(query, false);
  const clause = askRequestClauses(query).find((part) => JOURNEY_RE.test(part));
  if (!clause) return null;
  const match = clause.match(JOURNEY_RE)!;
  const endpoints = stripTrailingQualifiers(stripTrailingPunctuation(
    clause.slice((match.index ?? 0) + match[0].length).replace(/^\s*to\s+/i, "").trim(),
  ));
  const originFirst = endpoints.match(/^from\s+(.+?)\s+to\s+(.+)$/i);
  if (originFirst) return { from: originFirst[1]!.trim(), to: originFirst[2]!.trim() };
  const originLast = endpoints.match(/^(.+?)\s+from\s+(.+)$/i);
  if (originLast) return { from: originLast[2]!.trim(), to: originLast[1]!.trim() };
  return { to: endpoints };
}

function priceQuestion(query: string): string {
  const clauses = askRequestClauses(semanticAskRequest(query, false)).map((clause) =>
    stripTrailingQualifiers(stripTrailingPunctuation(clause)),
  );
  const priceClauses = clauses.filter((clause) =>
    clause.length > 0 && !socialTurnKind(clause) && !((isCityStatusRequest(clause) || JOURNEY_RE.test(clause))
      && !ITEM_PRICE_RE.test(clause) && !PRICE_COMPARISON_RE.test(clause)),
  );
  return priceClauses.join(" and ");
}

export function namedMenuRequest(query: string): { venueName: string; subject: string } | null {
  const question = priceQuestion(query);
  const venueName = namedDrinkVenue(question);
  if (!venueName || PRICE_COMPARISON_RE.test(question)) return null;
  const subject = question.slice(0, question.search(/\bat\s+/i)).trim();
  if (!/\b(?:prices?|costs?|how much|menu|food|meals?|calories|calorie|kcal|dietary|vegan|vegetarian|gluten[- ]free|servings?)\b/i.test(subject)) return null;
  const priceSubject = priceComparisonSubject(question);
  if (priceSubject !== null && (PINT_COMPARISON_SUBJECT_RE.test(priceSubject) || PUB_COMPARISON_SUBJECT_RE.test(priceSubject) || PUB_LISTED_PINT_SUBJECT_RE.test(priceSubject) || !priceSubject)) return null;
  return { venueName, subject };
}

function priceComparisonSubject(query: string): string | null {
  const venueName = namedDrinkVenue(query);
  if (venueName && !PRICE_COMPARISON_RE.test(venueName) && !ITEM_PRICE_RE.test(venueName)) {
    const at = query.match(/\bat\s+/i)!;
    const start = at.index ?? 0;
    query = `${query.slice(0, start)} ${query.slice(start + at[0].length + venueName.length)}`;
  }
  const comparative = query.match(PRICE_COMPARISON_RE);
  const itemPrice = query.match(ITEM_PRICE_RE);
  const comparison = itemPrice ?? comparative;
  if (!comparison) return null;
  const normalizeSubject = (subject: string): string => stripTrailingQualifiers(
    stripTrailingPunctuation(subject).replace(/\s+costs?$/i, ""),
  ).replace(new RegExp(`^(?:(?:a|an|the)(?:\\s+|$))?(?:${ASK_COUNT}(?:\\s+|$))?`, "i"), "");
  let precedingItem = !/^how much/i.test(comparison[0])
    ? query.slice(0, comparison.index)
      .replace(WHERE_PRICE_QUESTION_RE, "")
      .replace(/^(?:what(?:'s|\s+(?:is|are|does|do)\b)|can you tell me|tell me|(?:please\s+)?(?:help me\s+)?(?:find(?: me| us)?|show me|get(?: me| us)?))\s*/i, "")
    : "";
  if (!itemPrice) {
    precedingItem = precedingItem.replace(new RegExp(`^(?:plan|sort(?: me)?)\\s+(?:a\\s+)?(?:big\\s+)?${PLAN_COMPARISON_SUBJECT}(?:\\s+for\\s+(?:two|three|four|five|six|a few|\\d+)(?:\\s+of us)?)?\\s*,?(?:\\s*(?:with|and))?\\s*$`, "i"), "");
    precedingItem = precedingItem
      .replace(/^(?:somewhere|anywhere|a place)\b/i, "")
      .replace(new RegExp(`^(?:plan(?: me)?|sort(?: me)?)(?:\\s+${ASK_COUNT})?(?:\\s+(?:a|an|the))?(?:\\s+|$)`, "i"), "");
  }
  const afterPrice = query.slice((comparison.index ?? 0) + comparison[0].length).trim()
    .replace(/\bfor\s+(?:two|three|four|five|six|a few|\d+)(?:\s+(?:of us|people))?(?=\s+(?:in|near|at|around|with|tonight)\b|[?.!]*$)/gi, "")
    .replace(/\bfor a quick one after work[?.!]*$/i, "");
  const subjects = [precedingItem, afterPrice].flatMap((part) => part.split(/\bfor\b|,/i)).map((part) => {
    const subject = part.replace(STOP_COUNT_RE, " ").replace(/(?:^|\s+)(?:in|near|nearby|at|around|round|close to)\b([^,]*?)(?=\s+(?:for|with)\b|,|$)/gi, (_location, place: string) => {
      if (isKnownAskPlacePhrase(place)) return " ";
      const conjunction = place.search(/\s+and\b/i);
      return conjunction < 0 ? " " : place.slice(conjunction);
    }).trim();
    return normalizeSubject(subject.replace(/^(?:and|with)(?:\s+|$)|\s+(?:and|with)$/gi, ""))
      .replace(PRICE_COMPARISON_RE, "").replace(/\s+/g, " ").trim();
  });
  return subjects.filter(Boolean).join(" ");
}

/** One semantic price decision, shared by free-text and raw model-tool boundaries. */
export function resolveAskPriceIntent(query: string): AskPriceIntent {
  if (namedPintSearch(query)) return { kind: "drink-venues" };
  query = priceQuestion(query);
  const subject = priceComparisonSubject(query);
  const menu = namedMenuRequest(query);
  const bareCategory = subject && RECORDED_PRICE_CATEGORIES.find(([pattern]) => pattern.test(subject));
  if (menu && !bareCategory && !/^drinks?$/i.test(subject ?? "")) return { kind: "menu", venueName: menu.venueName };
  if (subject === null) return { kind: "none" };
  const comparative = PRICE_COMPARISON_RE.test(query);
  const venueName = namedDrinkVenue(query);
  if (!subject && !comparative) return { kind: "pub-price", venueName };
  if (comparative && IMPLICIT_PUB_COMPARISON_SUBJECT_RE.test(subject)) {
    const prefix = query.slice(0, query.search(PRICE_COMPARISON_RE)).trim();
    if (/^(?:(?:find(?: me| us)?|show me)\s+)?(?:somewhere|anywhere|a place)$|^$/i.test(prefix)) {
      return { kind: "none" };
    }
  }
  const priceSubject = comparative && PLAN_RE.test(query)
    ? subject.replace(PLAN_COMPARISON_TAIL_RE, "") : subject;
  const food = FOOD_RE.test(priceSubject);
  if ((PINT_COMPARISON_SUBJECT_RE.test(priceSubject) || PUB_COMPARISON_SUBJECT_RE.test(priceSubject) || PUB_LISTED_PINT_SUBJECT_RE.test(priceSubject)) && (!food || comparative)) {
    return PLAN_RE.test(query) ? { kind: "plan" } : { kind: "pint", venueName, foodAvailability: food };
  }
  if (PLAN_RE.test(query) && PLAN_COMPARISON_SUBJECT_RE.test(subject)) return { kind: "plan" };
  if (FOOD_RE.test(subject)) {
    return {
      kind: "unsupported",
      coverage: {
        code: "UNSUPPORTED_FOOD_PRICE_COMPARISON",
        answer: "I can find pubs with food, but can't compare meal prices or check dietary options yet.",
      },
    };
  }
  const categorySubject = subject.replace(/^(?:(?:listed|recorded|decent|good|local)\s+)+/i, "");
  const category = RECORDED_DRINK_COMPARISON_SUBJECT_RE.test(subject)
    ? RECORDED_PRICE_CATEGORIES.find(([pattern]) => pattern.test(categorySubject))?.[1]
    : undefined;
  if (/^drinks?$/i.test(categorySubject)) {
    return venueName ? { kind: "recorded-drinks", venueName } : { kind: "drink-venues" };
  }
  if (category && venueName) return { kind: "recorded-drinks", venueName, category };
  if (NON_PINT_DRINK_RE.test(subject)) {
    return {
      kind: "unsupported",
      coverage: {
        code: "UNSUPPORTED_DRINK_PRICE_COMPARISON",
        answer: venueName
          ? "I don't have a price for that drink or size. Ask about another drink here."
          : "I can only compare pint prices across pubs. Name a pub and I'll check its other drinks.",
      },
    };
  }
  return {
    kind: "unsupported",
    coverage: {
      code: "UNSUPPORTED_PRICE_COMPARISON",
      answer: "I can only compare pint prices across pubs. Ask about pints, or name a pub to check its drinks.",
    },
  };
}

export function isVenueDiscoveryAsk(query: string): boolean {
  query = semanticAskRequest(query, false);
  if (VENUE_DISCOVERY_RE.test(query) || palAsksForVenueDiscovery(query)) return true;
  const priceQuery = priceQuestion(query);
  const intent = resolveAskPriceIntent(priceQuery);
  return PRICE_COMPARISON_RE.test(priceQuery)
    && (intent.kind === "none" || (intent.kind === "pint" && !intent.venueName
      && (extractArea(priceQuery) !== null || !/^(?:pints?|beer|pubs?)$/i.test(priceComparisonSubject(priceQuery) ?? ""))));
}

export function isIndependentAskTool(name: string): boolean {
  return name === "city_status" || name === "journey";
}

export function unsupportedPriceComparison(query: string): UnsupportedPriceComparison | null {
  const intent = resolveAskPriceIntent(query);
  return intent.kind === "unsupported" ? intent.coverage : null;
}

/** One pub's recorded drinks remain available even though cross-pub comparisons do not. */
export function recordedDrinkComparison(query: string): RoutedToolCall | null {
  const intent = resolveAskPriceIntent(query);
  return intent.kind === "menu"
    ? { name: "venue_drinks", args: { venueName: intent.venueName } }
    : intent.kind === "recorded-drinks"
    ? { name: "venue_drinks", args: { venueName: intent.venueName, ...(intent.category ? { drinkCategory: intent.category } : {}) } }
    : null;
}
// "it's quiet" is missing on purpose: quiet is how a drinker asks for a pub,
// so it stays with the venue search rather than becoming a reporting form.
const REPORT_OCCUPANCY_RE =
  /\b(it'?s (?:empty|full|rammed|packed|heaving)|report (?:the )?(?:crowd|occupancy)|no seats|some seats|log how busy)\b/i;

function trailingPlace(value: string | undefined): string | null {
  const place = value ? stripTrailingPunctuation(stripTrailingQualifiers(value)) : "";
  if (!place.includes("&")) return place || null;
  return isKnownAskPlacePhrase(place) ? place.replace(/\s*&\s*/g, " and ") : null;
}

/** "in X" at the end of an ask: a PLACE, never a pub. */
function extractInPlace(query: string): string | null {
  const match = stripTrailingPunctuation(query).match(/\bin\s+([A-Za-z][A-Za-z\s&'-]{1,40})$/i);
  return trailingPlace(match?.[1]);
}

/**
 * "near X" at the end of an ask: a CENTRE, which may be a pub or an area.
 *
 * The two are kept apart because the tools read them differently: an area word
 * the pack cannot place answers nothing rather than landing on a pub that
 * happens to share the name.
 */
function extractNearAnchorName(query: string): string | null {
  const match = stripTrailingPunctuation(query).match(
    /\b(?:near|nearby|around|round|close to|closest to)\s+([A-Za-z][A-Za-z\s&'-]{1,40})$/i,
  );
  return trailingPlace(match?.[1]);
}

export function extractArea(query: string): string | null {
  return extractInPlace(query) ?? extractNearAnchorName(query);
}

/**
 * A social turn is only a greeting or thanks, with at most a form of address
 * after it. Anything that also asks for something is not one.
 */
export function socialTurnKind(query: string): "greeting" | "thanks" | null {
  query = semanticAskRequest(query);
  if (
    /^(?:hi|hello|hey|hiya|heya|yo|howdy|evening|good (?:morning|afternoon|evening))(?:[\s,]+(?:there|pal|pub pal|mate|all|everyone))?[.!?\s]*$/i.test(
      query,
    )
  ) {
    return "greeting";
  }
  if (
    /^(?:thanks|thank you|thx|ty|ta|cheers|many thanks)(?:\s+(?:so much|a lot|very much|loads))?(?:[\s,]+(?:pal|pub pal|mate))?[.!?\s]*$/i.test(
      query,
    )
  ) {
    return "thanks";
  }
  return null;
}

function stripIntentWords(query: string): string {
  return query
    .replace(HERITAGE_RE, " ")
    .replace(PRICE_RE, " ")
    .replace(OPEN_MAP_RE, " ")
    .replace(JOURNEY_RE, " ")
    .replace(PLAN_RE, " ")
    .replace(/\b(the|a|an|pub|please|tonight|for)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The venue phrase left in a V0.1 concierge ask.
 *
 * Separate from `stripIntentWords` on purpose: these intents carry their own
 * vocabulary plus the place prepositions ("near", "at", "round"), and widening
 * the shared stripper would change what the heritage, price and journey tools
 * are handed.
 */
function stripConciergeIntentWords(query: string): string {
  return stripIntentWords(query)
    .replace(CHEAPEST_NEAR_RE, " ")
    .replace(VENUE_DRINKS_RE, " ")
    .replace(FIND_DESK_RE, " ")
    .replace(REPORT_OCCUPANCY_RE, " ")
    .replace(/\b(near|in|at|round|by|here|it'?s)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * A V0.1 concierge tool claiming one ask, or null when it may not.
 *
 * TWO rules govern every entry below, and they are what stop a new trigger
 * quietly taking an ask off a shipped tool.
 *
 *   1. A tool claims only when its OWN precondition holds. cheapest_pint_near
 *      needs an area or a near-style anchor; venue_drinks needs ONE named pub,
 *      never a place phrase; tonight_now is a now-question with no kind in it.
 *      A tool that cannot resolve what it needs falls through rather than
 *      answering with a guess.
 *   2. Where a more specific shipped intent matches the same words, the shipped
 *      tool keeps the ask. A named What's-On KIND is that intent: whats_on
 *      filters by it and no V0.1 tool does.
 */
type ConciergeClaim = { name: AskToolName; args: Record<string, unknown> };

function reportOccupancyClaim(text: string): ConciergeClaim | null {
  if (!REPORT_OCCUPANCY_RE.test(text)) return null;
  const venueName = stripConciergeIntentWords(text);
  return {
    name: "report_occupancy",
    args: { level: text, ...(venueName ? { venueName } : {}) },
  };
}

function findDeskClaim(text: string, listings: boolean): ConciergeClaim | null {
  // A shared question can start with the names of the pubs the friends picked.
  const request = COFFEE_RE.test(text) ? askRequestClauses(text).at(-1) ?? text : text;
  const coffee = !listings && COFFEE_RE.test(request) && !PLAN_RE.test(request)
    && !/\b(?:pints?|beers?|stouts?|porters?|ales?|lagers?|cocktails?|martinis?|guinness)\b/i.test(request);
  if (!coffee && !FIND_DESK_RE.test(request)) return null;
  // A pub or pint ask that happens to mention wifi is still a pub ask.
  if (PRICE_RE.test(request) || CHEAPEST_NEAR_RE.test(request) || /\bpubs?\b/i.test(request)) {
    return null;
  }
  if (coffee) {
    const place = (withoutNearReader(request) ?? request).replace(/[,\s]+please[.!?]*$/i, "");
    const area = extractArea(place) ?? deterministicAreaInText(place.replace(COFFEE_RE, "").trim(), defaultKnownAreas());
    return { name: "find_desk", args: { kindFilter: "cafe", ...(area ? { area } : {}) } };
  }
  const area = extractArea(text);
  return { name: "find_desk", args: area ? { area } : {} };
}

function tonightNowClaim(
  text: string,
  whatsOnKind: string | undefined,
): ConciergeClaim | null {
  if (!TONIGHT_NOW_RE.test(text)) return null;
  // "How busy" and "busy right now" still overlap a tube or weather ask, so
  // the city keeps those; a named kind belongs to whats_on.
  if (CITY_STATUS_RE.test(text) || whatsOnKind) return null;
  const area = extractArea(text);
  return { name: "tonight_now", args: area ? { area } : {} };
}

function venueDrinksClaim(text: string): ConciergeClaim | null {
  const comparison = recordedDrinkComparison(text);
  if (comparison) return comparison;
  if (!VENUE_DRINKS_RE.test(text)) return null;
  // "drink prices in Camden" names a PLACE. This tool reads one pub, so a
  // place phrase leaves it to the tools that answer about an area.
  if (extractArea(text)) return null;
  const venueName = stripConciergeIntentWords(text);
  if (!venueName) return null;
  return { name: "venue_drinks", args: { venueName } };
}

function cheapestNearClaim(text: string): ConciergeClaim | null {
  text = priceQuestion(text);
  if (!CHEAPEST_NEAR_RE.test(text) || PLAN_RE.test(text)) return null;
  const subject = priceComparisonSubject(text) ?? "";
  if (PUB_COMPARISON_SUBJECT_RE.test(subject) && PUB_DISCOVERY_CONSTRAINT_RE.test(subject)) return null;
  // "in Camden" is a place and only a place. "near The Lamb" is a centre, so it
  // rides the anchor slot, where a named pub still resolves.
  const place = extractInPlace(text);
  if (place) return { name: "cheapest_pint_near", args: { area: place } };
  const anchorName = extractNearAnchorName(text);
  if (anchorName) {
    return { name: "cheapest_pint_near", args: { venueName: anchorName } };
  }
  if (!NEAR_ANCHOR_RE.test(text)) return null;
  const venueName = stripConciergeIntentWords(text);
  return {
    name: "cheapest_pint_near",
    args: venueName ? { venueName } : {},
  };
}

function conciergeClaim(
  text: string,
  whatsOn: ReturnType<typeof detectWhatsOnIntent>,
): ConciergeClaim | null {
  return (
    reportOccupancyClaim(text) ??
    findDeskClaim(text, Boolean(whatsOn)) ??
    tonightNowClaim(text, whatsOn?.kind) ??
    venueDrinksClaim(text) ??
    (whatsOn ? null : cheapestNearClaim(text))
  );
}

const COUNT_WORDS: Readonly<Record<string, number>> = {
  1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
};
const COUNT_NOUN = /^(?:pubs?|bars?|venues?|places?|stops?)$/;
const COUNT_BREAKS = new Set([
  "a", "an", "and", "around", "at", "drink", "drinks", "each", "for", "from", "friends", "hour", "hours", "in",
  "mates", "minute", "minutes", "near", "of", "or", "over", "people", "per", "pint", "pints", "pounds", "quid",
  "round", "rounds", "than", "the", "to", "under", "us", "with",
]);
const COUNT_MODIFIERS_MAX = 4;

function countAt(words: readonly string[], index: number): { count: number; next: number } | null {
  const word = words[index]!;
  const couple = word === "a" && words[index + 1] === "couple" ? index + 1 : word === "couple" ? index : -1;
  if (couple >= 0) return { count: 2, next: words[couple + 1] === "of" ? couple + 2 : couple + 1 };
  const count = COUNT_WORDS[word];
  return count === undefined ? null : { count, next: index + 1 };
}

export function requestedVenueCount(query: string): number | null {
  const words = query.toLowerCase().match(/[a-z0-9'-]+|[^\sa-z0-9'-]/g) ?? [];
  for (let index = 0; index < words.length; index += 1) {
    const hit = countAt(words, index);
    if (!hit) continue;
    for (let next = hit.next; next < words.length && next <= hit.next + COUNT_MODIFIERS_MAX; next += 1) {
      const word = words[next]!;
      if (COUNT_NOUN.test(word)) return hit.count;
      if (COUNT_BREAKS.has(word) || COUNT_WORDS[word] !== undefined || !/^[a-z'-]+$/.test(word)) break;
    }
  }
  return null;
}

/** Several pubs and people to take to them: an ordered draft answers it. */
function isGroupCrawlAsk(text: string): boolean {
  return WITH_COMPANY_RE.test(text) && (requestedVenueCount(text) ?? 0) >= 2;
}

function quizRequirementCall(text: string, rawQuery: string): RoutedToolCall | null {
  if (PLAN_RE.test(text) && /\b(?:crawl|pubs|stops?)\b/i.test(text)) return { name: "propose_plan", args: { query: rawQuery } };
  const count = requestedVenueCount(text);
  const requirements = venueRequirementsInText(text);
  return requirements.some((requirement) => requirement.kind === "quiz")
    && (count !== null || requirements.some((requirement) => requirement.kind !== "quiz" || requirement.excluded))
    ? { name: "search_venues", args: { query: rawQuery, limit: count ?? 4 } }
    : null;
}

function hasVenueDiscoveryConstraints(query: string): boolean {
  const knownAreas = defaultKnownAreas();
  const constraints = conciergeConstraintsInText(query, knownAreas);
  const area = constraints.area?.toLocaleLowerCase("en-GB");
  return constraints.mood.length > 0 || constraints.groupSize !== undefined
    || constraints.maxPintPrice !== undefined
    || (area !== undefined && knownAreas.some((known) => known.toLocaleLowerCase("en-GB") === area));
}

function mapActionRequest(serviceText: string, mapText: string): string | null {
  const request = OPEN_MAP_RE.test(serviceText) ? serviceText : mapText;
  if (!OPEN_MAP_RE.test(request) || PLAN_RE.test(serviceText)
    || isVenueDiscoveryAsk(serviceText) || palAsksForVenueDiscovery(serviceText)
    || (request !== serviceText && hasVenueDiscoveryConstraints(serviceText))) return null;
  return request;
}

// A capitalised word inside a sentence names something ("The Lamb", "near
// Soho"). "I" and its contractions name nothing.
const NAMED_WORD_RE = /\s(?!I(?:'m|'ve|'d|'ll)?\b)\p{Lu}/u;

/**
 * Is this the plain map, asked for in the person's own words, with no pub or
 * place named beside it ("OK. Show me the map")? Such a request opens the map
 * itself, so no tool may read a pub name out of its leftover words.
 */
export function isGenericMapAsk(query: string): boolean {
  const mapText = semanticAskRequest(query);
  if (!GENERIC_MAP_COMMAND_RE.test(mapText) || navigationIsRefused(query)) return false;
  if (palMapAskTarget(query) !== null || palAsksForCurrentMap(query)) return false;
  return !semanticAskRequest(query, false)
    .split(/(?<=[.!?,;])\s+/)
    .some((sentence) => NAMED_WORD_RE.test(sentence.trim()));
}

export function askHasPriorityOverMap(query: string): boolean {
  const serviceText = semanticAskRequest(query, false);
  if (unsupportedPriceComparison(serviceText)) return true;
  return routeAskDeterministically(query).some(({ name }) =>
    name !== "propose_map_action" && (name !== "search_venues"
      || isVenueDiscoveryAsk(serviceText) || isVenueHoursQuestion(serviceText)
      || hasVenueDiscoveryConstraints(serviceText)),
  );
}

/**
 * Choose tools for a free-text ask. Order matters: specialised intents beat the
 * default venue search. Cap at two tools so the keyless path stays snappy.
 */
export function routeAskDeterministically(query: string): RoutedToolCall[] {
  const rawQuery = query.trim();
  const mapText = semanticAskRequest(rawQuery);
  const serviceText = semanticAskRequest(rawQuery, false);
  const text = serviceText || mapText;
  if (!text) return [];
  const priceIntent = resolveAskPriceIntent(text);

  const calls: RoutedToolCall[] = [];
  const push = (name: AskToolName, args: Record<string, unknown> = {}) => {
    if (calls.some((c) => c.name === name)) return;
    if (calls.length >= 2) return;
    calls.push({ name, args });
  };

  const clauses = askRequestClauses(text);
  if (clauses.some(isCityStatusRequest)) {
    push("city_status");
  }

  const journey = resolveAskJourney(text);
  if (journey) push("journey", { from: "London Bridge", ...journey });

  if (priceIntent.kind === "unsupported") return calls;
  if (isVenueHoursQuestion(text)) {
    push("search_venues", { query: rawQuery });
    return calls;
  }
  if (priceIntent.kind === "menu") {
    push("venue_drinks", { venueName: priceIntent.venueName });
    return calls;
  }

  if (AREA_BUZZ_RE.test(text)) {
    const area = extractArea(text) ?? "Westminster";
    push("area_buzz", { area });
  }

  if (HERITAGE_RE.test(text) && !isVenueDiscoveryAsk(text)) {
    push("venue_heritage", { query: rawQuery });
  }

  if (priceIntent.kind === "drink-venues") {
    push("search_venues", { query: rawQuery, limit: requestedVenueCount(text) ?? 4 });
    return calls;
  }

  const whatsOn = detectWhatsOnIntent(text);
  const quizCall = whatsOn?.kind === "quiz" ? quizRequirementCall(text, rawQuery) : null;
  if (quizCall) {
    push(quizCall.name, quizCall.args);
    return calls;
  }
  const claim = conciergeClaim(text, whatsOn);
  if (claim) {
    push(claim.name, claim.args);
    return calls;
  }

  if (whatsOn) {
    push("whats_on", { query: rawQuery });
    return calls;
  }

  const crawl = PLAN_RE.test(text) || isGroupCrawlAsk(text);
  if (PRICE_RE.test(text) && !crawl && !isVenueDiscoveryAsk(text)) {
    const venueName = priceIntent.kind === "pint" || priceIntent.kind === "pub-price"
      ? priceIntent.venueName ?? stripIntentWords(text) : stripIntentWords(text);
    push("venue_prices", venueName ? { venueName, query: rawQuery } : { query: rawQuery });
  }

  if (crawl) {
    push("propose_plan", { query: rawQuery });
  }

  // A refused command proposes no map move, and a generic one names no pub.
  const mapRequest = calls.length === 0 && !navigationIsRefused(rawQuery)
    ? mapActionRequest(text, mapText) : null;
  if (mapRequest) {
    const venueName = isGenericMapAsk(rawQuery) ? "" : stripIntentWords(mapRequest);
    push("propose_map_action", venueName ? { venueName } : { query: rawQuery });
  }

  if (calls.length === 0) {
    push("search_venues", { query: rawQuery, limit: requestedVenueCount(text) ?? 4 });
  }

  return calls;
}
