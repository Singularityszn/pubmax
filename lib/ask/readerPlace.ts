// "Near me" for Night OS Ask and typed Pub Pal: which asks use the reader's
// position, and the one shape that position travels in.

import { wantsPubs, withoutNearReader } from "@/lib/ask/nearReader";
import { FOOD_RE, isVenueHoursQuestion, requestedVenueCount, routeAskDeterministically, type RoutedToolCall } from "@/lib/ask/routingPolicy";
import type { AskToolName } from "@/lib/ask/types";
import { conciergeConstraintsInText, defaultKnownAreas } from "@/lib/concierge/intentPolicy";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { palPlaceInQuery } from "@/lib/palPlaces";
import { coarsenViewerPoint, type LatLngPoint } from "@/lib/geo";

const READER_PLACE_TOOLS: ReadonlySet<AskToolName> = new Set(["search_venues", "cheapest_pint_near", "propose_plan"]);

export const READER_PLACE_UNKNOWN = "I can't see where you are. Allow location, or name an area or a station.";

const ONE_PUB_RE = /\b(?:what time|when) (?:do|does|is|are|will)\b|\bhistory\b/i;
/** Late food has its own answer. This file reaches the browser, so it cannot load that parser. */
const LATE_RE = /\b(?:late\b|midnight|(?:after|until|till) \d)/i;
/** "at The Harp", "nearby King's Cross": a name the ask puts in place of the reader. "Prince of Wales" is one name. */
const NAMED_CENTRE_RE = /\b(?:at|in|near|by|around|to|from|(?<!\p{Lu}\S*\s)of|outside|opposite|beside)\s+(?:[Tt]he\s+)?(?!I\b)\p{Lu}/u;
/** A place or pub named without its capital: "pubs nearby peckham", "cheapest pint nearby the harp". */
const NEARBY_THE_RE = /\b(?:nearby|close by)\s+the\s+[a-z]/i;
let areaNameRe: RegExp | null = null;
function namesKnownArea(rest: string): boolean {
  areaNameRe ??= new RegExp(`\\b(?:${defaultKnownAreas().filter((name) => name.toLowerCase() !== "london")
    .map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "i");
  return areaNameRe.test(rest);
}

/**
 * The tools that answer this ask from where the reader is, or null when it is
 * not that kind of ask. A place, area or pub the ask names wins over the
 * reader. These asks never reach a model, so neither does the position.
 */
export function readerAskCalls(text: string): RoutedToolCall[] | null {
  const rest = withoutNearReader(text);
  if (rest === null || !wantsPubs(text) || ONE_PUB_RE.test(text) || NAMED_CENTRE_RE.test(rest)) return null;
  if (NEARBY_THE_RE.test(text) || palPlaceInQuery(text) || namesKnownArea(rest)) return null;
  if (isVenueHoursQuestion(text) || (FOOD_RE.test(text) && LATE_RE.test(text))) return null;
  const calls = routeAskDeterministically(text);
  // "How much is a pint near me" prices no one pub, so it is the cheapest-near ask.
  if (calls.length === 1 && calls[0]!.name === "venue_prices" && /\b(?:pints?|beers?)\b/i.test(text) && !/\b(?:at|in)\b(?!\s+\d)/i.test(rest)) {
    return [{ name: "cheapest_pint_near", args: {} }];
  }
  return calls.length > 0 && calls.every((call) => READER_PLACE_TOOLS.has(call.name)) ? calls : null;
}

export function needsReaderPlace(text: string): boolean {
  return readerAskCalls(text) !== null;
}

const REFINES_LIST_RE = /\b(?:(?:cheap|clos|near|quiet|cosi|nic|liveli|bigg|small|bett)(?:er|est)|others?|(?:another|different|next)(?: (?:one|pub|bar|place))?$|(?:what|where|anything|anywhere|somewhere) else|(?:any|some|show me|few|\d) more|open (?:now|late|tonight)|instead)\b|^more$/i;
/** A question about one thing, not a change to the list: "is it busy?", "who is playing". */
const ONE_THING_RE = /^(?:who|why|when|tell me|(?:is|was) (?:it|this|that)|how (?:is|are|do|does|did)|what(?:'s| is| are) (?!(?:the )?(?:cheap|clos|near)))\b/i;

/** The follow-up changes which nearby pubs are listed: "cheaper", "with a garden", "another one". */
export function refinesNearbyList(text: string): boolean {
  const plain = text.replace(/[\u2018\u2019]/g, "'").replace(/[?.!\s]+$/, "").trim();
  if (ONE_THING_RE.test(plain)) return false;
  const { mood, groupSize, maxPintPrice } = conciergeConstraintsInText(plain, defaultKnownAreas());
  return REFINES_LIST_RE.test(plain) || mood.length > 0 || groupSize !== undefined || maxPintPrice !== undefined
    || requestedVenueCount(plain) !== null || venueRequirementsInText(plain).length > 0;
}

/** "What about The Alexandra?", "is Prince of Wales open?": the server checks the name against the listed pubs. */
export function mayNamePub(text: string): boolean {
  return !/^(?:who|why|when)\b/i.test(text)
    && /\b[Tt]he \p{Lu}|(?:^|\b(?:about|and|is|does|has|do) )\p{Lu}[\p{L}'\u2019]*(?: (?:of|and|&))? \p{Lu}/u.test(text)
    && routeAskDeterministically(text).every((call) => call.name === "search_venues" || call.name === "propose_map_action");
}

/** A follow-up to a near-me ask, with "near me" added only when it is still about those pubs. */
export function followUpNearReader(query: string, text: string): string {
  if (!mayNamePub(text) && !refinesNearbyList(text)) return query;
  return [`${query} pubs near me`, `${query} near me`].find(needsReaderPlace) ?? query;
}

/** The position a request carries, coarsened again here, or null when it holds none. */
export function readerPointFrom(raw: unknown): LatLngPoint | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { lat, lng } = raw as Record<string, unknown>;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
  return coarsenViewerPoint({ lat, lng });
}
