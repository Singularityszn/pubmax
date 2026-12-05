import type { AskToolResult } from "@/lib/ask/toolContract";
import { CITIES, parseCityId, type CityId } from "@/lib/cities";
import type { ConciergeIntent } from "@/lib/concierge/rank";

// An asked-for area that names another known city is that city. A pub here
// named after it, or on a street called it, is no evidence of being there.
function otherCityAreaHint(area: string | undefined, cityId: CityId): string | null {
  const named = area ? parseCityId(area) : null;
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
): AskToolResult | null {
  const answerHint = otherCityAreaHint(intent.area, cityId);
  return answerHint
    ? { ok: false, tool, data: { intent, venues: [] }, provenance: [], cards: [], proposals: [], answerHint }
    : null;
}
