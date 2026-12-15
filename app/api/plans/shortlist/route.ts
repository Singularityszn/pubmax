import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { comparisonShortlistCandidates, comparisonShortlistIds, shortlistCandidates, shortlistFilters } from "@/lib/planShortlistCandidates.server";

import { matchFixtures } from "@/lib/sport/matchDay.server";

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  try {
    if (params.has("fixtures")) return jsonNoStore({ fixtures: await matchFixtures() });
    if (params.has("comparison")) {
      const ids = comparisonShortlistIds(params.get("comparison")?.split(","));
      if (!ids) return publicApiError("Choose two or three listed pubs.", "INVALID_REQUEST", 400);
      return jsonNoStore({ options: await comparisonShortlistCandidates(ids) });
    }
    const filters = shortlistFilters(params);
    if (!filters) return publicApiError("Choose a listed area and valid filters.", "INVALID_REQUEST", 400);
    return jsonNoStore({ options: await shortlistCandidates(filters) });
  } catch {
    return publicApiError("Could not check the listings. Try again.", "UNAVAILABLE", 503);
  }
}
