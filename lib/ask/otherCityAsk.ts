import type { AskToolResult } from "@/lib/ask/toolContract";
import { CITIES, type CityId } from "@/lib/cities";
import type { ConciergeIntent } from "@/lib/concierge/rank";
import { palPlaceInQuery } from "@/lib/palPlaces";
import { normalizeSearchText } from "@/lib/textSlug";

export function otherCityInAsk(query: string, area: string | undefined, cityId: CityId, venues: readonly { name: string; searchText?: string }[] = []): CityId | null {
  const placeTypes = new Set("street st road rd lane circus".split(" "));
  const cityWords = Object.keys(CITIES).join("|");
  const withoutPlaceNames = `${query} ${area ?? ""}`.replace(
    new RegExp(`\\b(${cityWords})\\b(?=\\s+([a-z]+)\\b)`, "gi"),
    (match, _city: string, next: string) => placeTypes.has(next.toLowerCase()) ? " " : match,
  );
  let text = normalizeSearchText(withoutPlaceNames);
  let placeQuery = normalizeSearchText(`${query}. ${area ?? ""}`).replace(/\band\s+(?!near\b|around\b|in\b|at\b|close to\b)/g, "and near ");
  const protectedNames = venues.map((venue) => venue.name);
  const seenPlaces = new Set<string>();
  let place = cityId === "london" ? palPlaceInQuery(placeQuery) : null;
  while (place) {
    if (seenPlaces.has(place.name)) break;
    seenPlaces.add(place.name);
    protectedNames.push(place.name);
    const name = normalizeSearchText(place.name).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const remaining = placeQuery.replace(new RegExp(name, "i"), " ");
    if (remaining === placeQuery) break;
    placeQuery = remaining;
    place = palPlaceInQuery(placeQuery);
  }
  for (const name of protectedNames) {
    const normalized = normalizeSearchText(name);
    if (!normalized) continue;
    const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(`\\b${escaped}\\b`, "g"), " ");
  }
  // A city the ask rules out ("not in Oxford", "except Bristol") is no destination.
  const asked = text.replace(new RegExp(
    `\\b(?:not|except|avoid|avoiding|outside(?:\\s+of)?)\\s+(?:(?:in|near|around|at|to|into|round)\\s+)?(?:${cityWords})\\b`,
    "g",
  ), " ");
  return (Object.keys(CITIES) as CityId[]).find((id) => id !== cityId && new RegExp(
    `\\b(?:in|near|around|at|to|into|round)\\s+${id}\\b|\\b${id}\\s+(?:pubs?|bars?|crawl|pints?|boozers?|drinks?)\\b`,
  ).test(asked)) ?? null;
}

function otherCityAreaHint(query: string, area: string | undefined, cityId: CityId, venues: readonly { name: string; searchText?: string }[]): string | null {
  const named = otherCityInAsk(query, area, cityId, venues);
  if (named === null || named === cityId) return null;
  const there = CITIES[named].displayName;
  const switchLine = CITIES[named].enabled ? ` Switch the city to ${there} to search there.` : "";
  return `I'm only searching ${CITIES[cityId].displayName} pubs here, so I can't answer for ${there}.${switchLine}`;
}

/** The discovery or crawl answer for another city's ask: the limitation, and no pub from this city. */
export function otherCityToolResult(
  tool: "search_venues" | "propose_plan",
  intent: ConciergeIntent,
  cityId: CityId,
  query: string,
  venues: readonly { name: string; searchText?: string }[],
  originalQuery: string,
): AskToolResult | null {
  const answerHint = otherCityAreaHint(originalQuery, undefined, cityId, venues)
    ?? otherCityAreaHint(query, intent.area, cityId, venues);
  return answerHint
    ? { ok: false, tool, data: { intent, venues: [] }, provenance: [], cards: [], proposals: [], answerHint }
    : null;
}
