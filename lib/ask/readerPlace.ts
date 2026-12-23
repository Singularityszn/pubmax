// "Near me" for Night OS Ask and typed Pub Pal: which asks use the reader's
// position, and the one shape that position travels in.

import { withoutNearReader } from "@/lib/ask/nearReader";
import { FOOD_RE, isVenueHoursQuestion, routeAskDeterministically, type RoutedToolCall } from "@/lib/ask/routingPolicy";
import type { AskCard, AskToolName } from "@/lib/ask/types";
import { defaultKnownAreas, deterministicAreaInText } from "@/lib/concierge/intentPolicy";
import { palPlaceInQuery } from "@/lib/palPlaces";
import { coarsenViewerPoint, type LatLngPoint } from "@/lib/geo";

const READER_PLACE_TOOLS: ReadonlySet<AskToolName> = new Set(["search_venues", "cheapest_pint_near", "propose_plan"]);

export const READER_PLACE_UNKNOWN = "I can't see where you are. Allow location, or name an area or a station.";

/** The ask is for somewhere to drink, not for the weather or one pub's facts. */
const WANTS_PUBS_RE = /\b(?:pubs?|bars?|boozers?|pints?|beers?|guinness|lagers?|ales?|ciders?|drinks?|drinking|crawl|somewhere|anywhere|places?|spots?|where(?:'s| is) good|what(?:'s| is) good)\b/i;
const ONE_PUB_RE = /\b(?:what time|when) (?:do|does|is|are|will)\b|\bhistory\b/i;
/** Late food has its own answer. This file reaches the browser, so it cannot load that parser. */
const LATE_RE = /\b(?:late|later|midnight|tonight|(?:after|until|till|at) \d)/i;
/** "at The Harp", "nearby King's Cross": a name the ask puts in place of the reader. */
const NAMED_CENTRE_RE = /\b(?:at|in|near|by|around|to|from|of|outside|opposite|beside)\s+(?:[Tt]he\s+)?(?!I\b)\p{Lu}/u;
const NEARBY_NAME_RE = /\b(?:nearby|close by)\s+(?:[Tt]he\s+)?(?!I\b)\p{Lu}/u;

/**
 * The tools that answer this ask from where the reader is, or null when it is
 * not that kind of ask. A place, area or pub the ask names wins over the
 * reader. These asks never reach a model, so neither does the position.
 */
export function readerAskCalls(text: string): RoutedToolCall[] | null {
  const rest = withoutNearReader(text);
  if (rest === null || !WANTS_PUBS_RE.test(text) || ONE_PUB_RE.test(text) || NAMED_CENTRE_RE.test(rest)) return null;
  if (NEARBY_NAME_RE.test(text) || palPlaceInQuery(text) || deterministicAreaInText(rest, defaultKnownAreas())) return null;
  if (isVenueHoursQuestion(text) || (FOOD_RE.test(text) && LATE_RE.test(text))) return null;
  const calls = routeAskDeterministically(text);
  // "How much is a pint near me" prices no one pub, so it is the cheapest-near ask.
  if (calls.length === 1 && calls[0]!.name === "venue_prices" && /\b(?:pints?|beers?)\b/i.test(text) && !/\b(?:at|in)\b/i.test(rest)) {
    return [{ name: "cheapest_pint_near", args: {} }];
  }
  return calls.length > 0 && calls.every((call) => READER_PLACE_TOOLS.has(call.name)) ? calls : null;
}

export function needsReaderPlace(text: string): boolean {
  return readerAskCalls(text) !== null;
}

/** The position a request carries, coarsened again here, or null when it holds none. */
export function readerPointFrom(raw: unknown): LatLngPoint | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { lat, lng } = raw as Record<string, unknown>;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
  return coarsenViewerPoint({ lat, lng });
}

/** Cards fit to keep in a chat: walking times to several pubs would give the reader's position away. */
export function withoutReaderDistance(cards: readonly AskCard[]): AskCard[] {
  return cards.map((card) => ({
    ...card,
    note: card.note.split(" · ").filter((part) => !/^\d+ min walk$/.test(part)).join(" · "),
  }));
}
