// Deterministic Ask routing and deferred conversation refinement.
// Client navigation reads the shared rules without loading this deferred module.

import { withRoundHeadcount } from "@/lib/concierge/roundBudget";
import { askAgainNearReader, wantsPubs, withoutNearReader } from "@/lib/ask/nearReader";
import { followUpNearReader } from "@/lib/ask/readerPlace";
import { COFFEE_RE, semanticAskRequest, stripTrailingPunctuation } from "@/lib/ask/requestPolicy";
import { defaultKnownAreas, deterministicAreaInText, extractExplicitBudget } from "@/lib/concierge/intentPolicy";
import { extractArea, FOOD_RE, isVenueDiscoveryAsk, requestedVenueCount, resolveAskPriceIntent, routeAskDeterministically, socialTurnKind } from "@/lib/ask/routingPolicy";
import { venueRequirementsInText } from "@/lib/concierge/requirements";
import { palPlaceInQuery } from "@/lib/palPlaces";

export { askRequestClauses } from "@/lib/ask/requestPolicy";
export {
  extractArea,
  isIndependentAskTool,
  isVenueDiscoveryAsk,
  isVenueHoursQuestion,
  namedMenuRequest,
  recordedDrinkComparison,
  resolveAskJourney,
  resolveAskPriceIntent,
  routeAskDeterministically,
  socialTurnKind,
  unsupportedPriceComparison,
} from "@/lib/ask/routingPolicy";
export type { RoutedToolCall, UnsupportedPriceComparison } from "@/lib/ask/routingPolicy";

const NEAR_READER_LOCALITY = "pubs near me";

/**
 * A short follow-up borrows the prior turn's PLACE only. A social prior turn
 * ("hi", "thanks") is not context, so a bare "Soho" after it stays "Soho". The current ask's
 * own claim wins, so a pint ask after a wifi ask cannot be swallowed by
 * find_desk matching the earlier sentence.
 */
const SAME_AREA_REFERENCE_RE = /(?:\b(?:in|near|around)\s+)?\b(?:the\s+)?same\s+(?:area|patch|neighbou?rhood)\b/i;

function priorAskLocality(priorLines: readonly string[]): string | undefined {
  const knownAreas = defaultKnownAreas();
  return priorLines.map((line) => semanticAskRequest(line, false)).map((line) => {
    if (socialTurnKind(line) || (FOOD_RE.test(line) && !isVenueDiscoveryAsk(line))) return undefined;
    const prior = line.replace(SAME_AREA_REFERENCE_RE, "");
    const place = palPlaceInQuery(prior);
    if (place) return `near ${place.name}`;
    const rest = withoutNearReader(prior);
    if (rest !== null && wantsPubs(prior) && !deterministicAreaInText(rest, knownAreas)) return NEAR_READER_LOCALITY;
    const area = deterministicAreaInText(prior, knownAreas) ?? extractArea(prior);
    return area ? `in ${area}` : undefined;
  }).findLast(Boolean);
}

/** A pint-budget refinement keeps the discovered area without replacing a named subject. */
export function refineVenueBudgetFollowUp(query: string, priorUserContent: string | readonly string[] | null | undefined): string | null {
  const text = semanticAskRequest(query, false);
  if (!priorUserContent || !SAME_AREA_REFERENCE_RE.test(text)
    || extractExplicitBudget(text) === undefined) return null;
  const price = resolveAskPriceIntent(text);
  if (price.kind !== "none" && price.kind !== "pint") return null;
  const knownAreas = defaultKnownAreas();
  const request = text.replace(SAME_AREA_REFERENCE_RE, "");
  if (deterministicAreaInText(request, knownAreas)) {
    return isVenueDiscoveryAsk(text) ? null : query.replace(SAME_AREA_REFERENCE_RE, "pubs");
  }
  if (/\bat\s+\S/i.test(text)) return null;
  const priorLines = typeof priorUserContent === "string" ? [priorUserContent] : priorUserContent;
  const priorLocality = priorAskLocality(priorLines);
  return priorLocality ? query.replace(SAME_AREA_REFERENCE_RE, `pubs ${priorLocality}`) : null;
}

function isPlacelessRequirementAsk(text: string): boolean {
  if (extractArea(text)) return false;
  return requestedVenueCount(text) !== null
    || venueRequirementsInText(text).some((requirement) => requirement.kind !== "drink");
}

export function refineVenueLocalityFollowUp(
  query: string,
  priorUserContent: string | null | undefined,
  priorUserContents?: readonly string[],
): string | null {
  const budgetFollowUp = refineVenueBudgetFollowUp(query, priorUserContents ?? priorUserContent);
  if (budgetFollowUp) return budgetFollowUp;
  const text = semanticAskRequest(query, false);
  const sameAreaReference = SAME_AREA_REFERENCE_RE.test(text);
  const request = text.replace(SAME_AREA_REFERENCE_RE, "");
  const words = request.trim().split(/\s+/).filter(Boolean);
  if (!priorUserContent || (words.length === 0 && !sameAreaReference)) return query;
  const requirementFollowUp = words.length > 4 && isPlacelessRequirementAsk(request);
  if (words.length > 4 && !requirementFollowUp) return query;
  if (socialTurnKind(text) || socialTurnKind(priorUserContent)) return query;
  if (COFFEE_RE.test(priorUserContent)) {
    const place = stripTrailingPunctuation(text).replace(/^(?:in|near|around)\s+/i, "");
    const area = deterministicAreaInText(place, defaultKnownAreas());
    if (area && area.toLowerCase() === place.toLowerCase()) {
      const prior = routeAskDeterministically(priorUserContent);
      if (prior.length === 1 && prior[0]?.args.kindFilter === "cafe") return `Cafés in ${area}`;
    }
  }
  const priorLocality = priorAskLocality(priorUserContents ?? [priorUserContent]);
  const namesPlace = () => Boolean(deterministicAreaInText(request, defaultKnownAreas()) || extractArea(request) || palPlaceInQuery(request));
  if (priorLocality === NEAR_READER_LOCALITY && !sameAreaReference && !namesPlace()) return followUpNearReader(query, request);
  const current = routeAskDeterministically(query);
  if (current.some((call) => call.name !== "search_venues")) return query;
  if (namesPlace()) {
    return priorLocality || isVenueDiscoveryAsk(request) ? query : null;
  }
  if (priorLocality) return sameAreaReference
    ? query.replace(SAME_AREA_REFERENCE_RE, `pubs ${priorLocality}`)
    : `${query}${text === query ? "" : "."} ${priorLocality}`;
  return requirementFollowUp ? query : null;
}

export function refineRoutedAskQuery(
  query: string,
  priorUserContent: string | null | undefined,
  priorUserContents?: readonly string[],
): string {
  const round = withRoundHeadcount(query, priorUserContent ?? undefined);
  if (round !== query) return round;
  const nearReader = askAgainNearReader(query, priorUserContent);
  if (nearReader) return nearReader;
  return refineVenueLocalityFollowUp(query, priorUserContent, priorUserContents) ?? `${priorUserContent}; ${query}`;
}
